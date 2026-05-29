import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { buildUnsupportedFormatMessage, detectFormat } from "./format-detect.js";
import { loadTranscribeConfig } from "./config.js";
import { formatMeter } from "./meter.js";
import { convertPdf as realConvertPdf } from "./pdf.js";
import { ensureHybridServer as realEnsureHybridServer } from "./hybrid-server.js";
import { convertCsvFileToMarkdown } from "./csv.js";
import { TranscribeError, toTranscribeError } from "./errors.js";
import { getPackageVersion, resolvePackageRoot } from "./runtime.js";
import type { CliExecutionResult, EngineConfig, MeterStats, RunCliOptions, TranscribeRequest } from "./types.js";

interface ParsedArgv {
    payload?: string;
    help: boolean;
    version: boolean;
    noHybrid: boolean;
    json: boolean;
}

const URL_PATTERN = /^https?:\/\//i;

export async function runCli(options: RunCliOptions): Promise<CliExecutionResult> {
    const env = options.env ?? process.env;
    const packageRoot = options.packageRoot ?? resolvePackageRoot(import.meta.url, env);
    const now = options.now ?? Date.now;

    try {
        const parsedArgv = parseArgv(options.argv);

        if (parsedArgv.help) {
            return { exitCode: 0, stdout: `${buildHelpText()}\n`, stderr: "" };
        }
        if (parsedArgv.version) {
            return { exitCode: 0, stdout: `${getPackageVersion(packageRoot)}\n`, stderr: "" };
        }

        const { config } = loadTranscribeConfig(packageRoot, env);
        const request = await parseRequest({ parsedArgv, stdin: options.stdin });

        if (URL_PATTERN.test(request.input)) {
            throw new TranscribeError("PHASE_GATED", "transcribe-cli: URL input is not supported. Download the file first, then run that local path.");
        }

        const start = now();
        const inputPath = resolve(options.cwd ?? process.cwd(), request.input);
        assertInputFile(request.input, inputPath);

        const buffer = readFileSync(inputPath);
        const detected = detectFormat({ filePath: request.input, buffer });

        if (detected.format === "url") {
            throw new TranscribeError("PHASE_GATED", "transcribe-cli: URL input is not supported. Download the file first, then run that local path.");
        }
        if (detected.format === "unknown") {
            throw new TranscribeError("UNSUPPORTED_FORMAT", buildUnsupportedFormatMessage(detected));
        }

        if (detected.format === "csv") {
            const conversion = convertCsvFileToMarkdown(inputPath);
            const stats: MeterStats = { format: "csv", mode: "deterministic", rows: conversion.rows, columns: conversion.columns };
            return {
                exitCode: 0,
                stdout: withTrailingNewline(conversion.markdown),
                stderr: `${formatMeter(stats, Math.max(0, now() - start))}\n`,
            };
        }

        const engine = config.engine;
        const useHybrid = resolveUseHybrid(request, parsedArgv, engine);
        const convertPdf = options.convertPdf ?? realConvertPdf;
        const ensureServer = options.ensureHybridServer ?? realEnsureHybridServer;

        let hybridUrl: string | undefined;
        let backendState: MeterStats["backend"];
        if (useHybrid) {
            const status = await ensureServer({ engine, packageRoot, env, progressWriter: options.progressWriter });
            hybridUrl = status.url;
            backendState = status.state;
        }

        const sidecarDir = join(dirname(inputPath), `${fileStem(inputPath)}.imgs`);
        const outcome = await convertPdf({
            inputPath,
            asJson: request.json === true,
            useHybrid,
            engine,
            images: config.images,
            sidecarDir,
            hybridUrl,
            progressWriter: options.progressWriter,
        });

        const stats: MeterStats = {
            format: "pdf",
            mode: useHybrid ? "hybrid" : "native",
            backend: backendState,
            figureCount: outcome.figureCount,
        };
        return {
            exitCode: 0,
            stdout: withTrailingNewline(outcome.output),
            stderr: `${formatMeter(stats, Math.max(0, now() - start))}\n`,
        };
    } catch (error) {
        const transcribeError = toTranscribeError(error);
        return { exitCode: transcribeError.exitCode, stdout: "", stderr: `${transcribeError.message}\n` };
    }
}

function resolveUseHybrid(request: TranscribeRequest, parsedArgv: ParsedArgv, engine: EngineConfig): boolean {
    if (engine.hybrid === "off") {
        return false;
    }
    if (parsedArgv.noHybrid) {
        return false;
    }
    if (request.hybrid === false) {
        return false;
    }
    return true;
}

async function parseRequest(options: { parsedArgv: ParsedArgv; stdin?: NodeJS.ReadableStream }): Promise<TranscribeRequest> {
    const payload = options.parsedArgv.payload ?? (await readStdin(options.stdin));
    if (!payload) {
        throw new TranscribeError("INVALID_INPUT", "transcribe-cli: expected a file path or a JSON object with an input field.");
    }

    const parsed = parsePayload(payload);
    return {
        input: parsed.input,
        json: options.parsedArgv.json || parsed.json === true,
        hybrid: options.parsedArgv.noHybrid ? false : parsed.hybrid,
    };
}

function parseArgv(argv: string[]): ParsedArgv {
    const parsed: ParsedArgv = { help: false, version: false, noHybrid: false, json: false };

    for (const arg of argv) {
        if (arg === "--help" || arg === "-h") {
            parsed.help = true;
            continue;
        }
        if (arg === "--version" || arg === "-v") {
            parsed.version = true;
            continue;
        }
        if (arg === "--no-hybrid") {
            parsed.noHybrid = true;
            continue;
        }
        if (arg === "--json") {
            parsed.json = true;
            continue;
        }
        if (arg.startsWith("-")) {
            throw new TranscribeError("INVALID_INPUT", `transcribe-cli: unknown flag: ${arg}`);
        }
        if (parsed.payload !== undefined) {
            throw new TranscribeError("INVALID_INPUT", "transcribe-cli: expected a single file path or JSON object.");
        }
        parsed.payload = arg;
    }

    return parsed;
}

function parsePayload(payload: string): TranscribeRequest {
    const trimmed = payload.trim();
    if (trimmed.length === 0) {
        throw new TranscribeError("INVALID_INPUT", "transcribe-cli: expected a non-empty file path or JSON input.");
    }

    if (trimmed.startsWith("{")) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(trimmed);
        } catch (error) {
            throw new TranscribeError("INVALID_INPUT", `transcribe-cli: invalid JSON input: ${error instanceof Error ? error.message : "unknown error"}`);
        }

        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new TranscribeError("INVALID_INPUT", "transcribe-cli: JSON input must be an object.");
        }

        const record = parsed as Record<string, unknown>;
        const input = record.input;
        if (typeof input !== "string" || input.trim().length === 0) {
            throw new TranscribeError("INVALID_INPUT", "transcribe-cli: JSON input must include a non-empty string `input` field.");
        }

        return {
            input: input.trim(),
            json: record.json === true,
            hybrid: typeof record.hybrid === "boolean" ? record.hybrid : undefined,
        };
    }

    return { input: trimmed };
}

async function readStdin(stdin: NodeJS.ReadableStream | undefined): Promise<string> {
    if (!stdin || (stdin as NodeJS.ReadableStream & { isTTY?: boolean }).isTTY) {
        return "";
    }

    const chunks: Buffer[] = [];
    for await (const chunk of stdin) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    return Buffer.concat(chunks).toString("utf-8");
}

function assertInputFile(originalInput: string, resolvedPath: string): void {
    if (!existsSync(resolvedPath) || !statSync(resolvedPath).isFile()) {
        throw new TranscribeError("FILE_NOT_FOUND", `transcribe-cli: file not found: ${originalInput}`);
    }
}

function fileStem(filePath: string): string {
    const base = basename(filePath);
    const ext = extname(base);
    return ext.length > 0 ? base.slice(0, -ext.length) : base;
}

function withTrailingNewline(value: string): string {
    return value.endsWith("\n") ? value : `${value}\n`;
}

function buildHelpText(): string {
    return [
        "transcribe-cli",
        "",
        "Turn a local PDF (or CSV) into markdown on stdout.",
        "PDFs run through opendataloader-pdf; hybrid mode (formulas, scanned-page OCR, complex tables) is on by default.",
        "",
        "Usage:",
        "  transcribe-cli /path/to/paper.pdf",
        "  transcribe-cli /path/to/paper.pdf --no-hybrid",
        "  transcribe-cli /path/to/paper.pdf --json",
        "  transcribe-cli '{\"input\":\"/path/to/table.csv\"}'",
        "  printf '%s' '{\"input\":\"/path/to/paper.pdf\"}' | transcribe-cli",
        "",
        "Supported inputs:",
        "  .pdf   full extraction (text, tables, headings, reading order, equations, figures)",
        "  .csv   deterministic conversion to a markdown table (.tsv too)",
        "",
        "For Word/HWP, export to PDF first. For Excel, save as CSV first.",
        "",
        "Flags:",
        "  --no-hybrid      Skip the AI backend; native engine only (digital-text PDFs)",
        "  --json           Emit structured JSON (page numbers + bounding boxes) instead of markdown",
        "  --help, -h       Show help",
        "  --version, -v    Show version",
    ].join("\n");
}
