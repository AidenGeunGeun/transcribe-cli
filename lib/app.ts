import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { buildUnsupportedFormatMessage, detectFormat, SUPPORTED_FORMATS_SENTENCE } from "./format-detect.js";
import { loadTranscribeConfig } from "./config.js";
import { formatMeter } from "./meter.js";
import { convertPdf as realConvertPdf } from "./pdf.js";
import { convertKordoc as realConvertKordoc } from "./kordoc.js";
import { ensureHybridServer as realEnsureHybridServer } from "./hybrid-server.js";
import { convertCsvFileToMarkdown } from "./csv.js";
import { createOutputDir, renderReceipt, writeArtifact } from "./receipt.js";
import { TranscribeError, toTranscribeError } from "./errors.js";
import { getPackageVersion, resolvePackageRoot } from "./runtime.js";
import { KORDOC_FORMATS } from "./types.js";
import type {
    CliExecutionResult,
    EngineConfig,
    KordocImage,
    MeterStats,
    ReceiptArtifacts,
    ReceiptWarning,
    RunCliOptions,
    SuccessReceipt,
    SupportedFormat,
    TranscribeRequest,
} from "./types.js";

interface ParsedArgv {
    payload?: string;
    help: boolean;
    version: boolean;
    noHybrid: boolean;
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
            throw new TranscribeError("URL_INPUT", "transcribe-cli: URL input is not supported. Download the file first, then run that local path.");
        }

        const start = now();
        const inputPath = resolve(options.cwd ?? process.cwd(), request.input);
        assertInputFile(request.input, inputPath);

        const buffer = readFileSync(inputPath);
        const detected = await detectFormat({ filePath: request.input, buffer });

        if (detected.format === "url") {
            throw new TranscribeError("URL_INPUT", "transcribe-cli: URL input is not supported. Download the file first, then run that local path.");
        }
        if (detected.format === "unknown") {
            throw new TranscribeError("UNSUPPORTED_FORMAT", buildUnsupportedFormatMessage(detected));
        }

        const stem = fileStem(inputPath);
        const outputDir = createOutputDir(stem);

        if (detected.format === "csv") {
            return convertCsv({ inputPath, stem, outputDir, start, now });
        }

        if (KORDOC_FORMATS.has(detected.format)) {
            return await convertWithKordoc({ options, format: detected.format, inputPath, buffer, stem, outputDir, start, now });
        }

        return await convertWithOpendataloader({ options, parsedArgv, config, env, packageRoot, inputPath, stem, outputDir, start, now });
    } catch (error) {
        const transcribeError = toTranscribeError(error);
        const receipt = renderReceipt({
            success: false,
            error: { code: transcribeError.code, message: transcribeError.message },
        });
        return { exitCode: transcribeError.exitCode, stdout: receipt, stderr: `${transcribeError.message}\n` };
    }
}

function convertCsv(context: {
    inputPath: string;
    stem: string;
    outputDir: string;
    start: number;
    now: () => number;
}): CliExecutionResult {
    const conversion = convertCsvFileToMarkdown(context.inputPath);
    const markdownPath = writeArtifact(context.outputDir, `${context.stem}.md`, conversion.markdown);
    const jsonPath = writeArtifact(
        context.outputDir,
        `${context.stem}.json`,
        JSON.stringify(
            { engine: "builtin-csv", format: "csv", rows: conversion.rows, columns: conversion.columns, records: conversion.records },
            null,
            2,
        ),
    );

    const elapsedMs = Math.max(0, context.now() - context.start);
    const receipt = buildSuccessReceipt({
        format: "csv",
        engine: "builtin-csv",
        status: "ok",
        input: context.inputPath,
        outputDir: context.outputDir,
        artifacts: { markdown: markdownPath, json: jsonPath },
        metadata: { rows: conversion.rows, columns: conversion.columns },
        warnings: [],
        elapsedMs,
    });

    const stats: MeterStats = { format: "csv", engine: "builtin-csv", mode: "deterministic", rows: conversion.rows, columns: conversion.columns };
    return { exitCode: 0, stdout: renderReceipt(receipt), stderr: `${formatMeter(stats, elapsedMs)}\n` };
}

async function convertWithKordoc(context: {
    options: RunCliOptions;
    format: SupportedFormat;
    inputPath: string;
    buffer: Buffer;
    stem: string;
    outputDir: string;
    start: number;
    now: () => number;
}): Promise<CliExecutionResult> {
    const convert = context.options.convertKordoc ?? realConvertKordoc;
    const outcome = await convert({ inputPath: context.inputPath, buffer: context.buffer, format: context.format });

    let markdown = outcome.markdown;
    let imagesDir: string | undefined;
    if (outcome.images.length > 0) {
        imagesDir = join(context.outputDir, `${context.stem}.imgs`);
        mkdirSync(imagesDir, { recursive: true });
        for (const image of outcome.images) {
            writeFileSync(join(imagesDir, basename(image.filename)), image.data);
        }
        markdown = rewriteImageLinks(markdown, outcome.images, `${context.stem}.imgs`);
    }

    const markdownPath = writeArtifact(context.outputDir, `${context.stem}.md`, markdown);
    const jsonPath = writeArtifact(context.outputDir, `${context.stem}.json`, JSON.stringify(outcome.structured, null, 2));

    const artifacts: ReceiptArtifacts = { markdown: markdownPath, json: jsonPath };
    if (imagesDir !== undefined) {
        artifacts.images = imagesDir;
    }

    const elapsedMs = Math.max(0, context.now() - context.start);
    const receipt = buildSuccessReceipt({
        format: context.format,
        engine: "kordoc",
        status: outcome.degraded ? "degraded" : "ok",
        input: context.inputPath,
        outputDir: context.outputDir,
        artifacts,
        metadata: outcome.metadata,
        warnings: outcome.warnings,
        elapsedMs,
    });

    const stats: MeterStats = { format: context.format, engine: "kordoc" };
    return { exitCode: 0, stdout: renderReceipt(receipt), stderr: `${formatMeter(stats, elapsedMs)}\n` };
}

async function convertWithOpendataloader(context: {
    options: RunCliOptions;
    parsedArgv: ParsedArgv;
    config: { engine: EngineConfig; images: { output: "external" | "embedded" | "off"; format: "png" | "jpeg" } };
    env: NodeJS.ProcessEnv;
    packageRoot: string;
    inputPath: string;
    stem: string;
    outputDir: string;
    start: number;
    now: () => number;
}): Promise<CliExecutionResult> {
    const engine = context.config.engine;
    const useHybrid = resolveUseHybrid(context.parsedArgv, engine);
    const convertPdf = context.options.convertPdf ?? realConvertPdf;
    const ensureServer = context.options.ensureHybridServer ?? realEnsureHybridServer;

    let hybridUrl: string | undefined;
    let backendState: MeterStats["backend"];
    if (useHybrid) {
        const status = await ensureServer({
            engine,
            packageRoot: context.packageRoot,
            env: context.env,
            progressWriter: context.options.progressWriter,
        });
        hybridUrl = status.url;
        backendState = status.state;
    }

    const sidecarDir = join(context.outputDir, `${context.stem}.imgs`);
    const outcome = await convertPdf({
        inputPath: context.inputPath,
        stem: context.stem,
        outputDir: context.outputDir,
        useHybrid,
        engine,
        images: context.config.images,
        sidecarDir,
        hybridUrl,
        progressWriter: context.options.progressWriter,
    });

    const artifacts: ReceiptArtifacts = { markdown: outcome.markdownPath, json: outcome.jsonPath };
    if (outcome.figureCount > 0) {
        artifacts.images = sidecarDir;
    }

    const elapsedMs = Math.max(0, context.now() - context.start);
    const receipt = buildSuccessReceipt({
        format: "pdf",
        engine: "opendataloader",
        status: "ok",
        input: context.inputPath,
        outputDir: context.outputDir,
        artifacts,
        metadata: outcome.metadata,
        warnings: [],
        elapsedMs,
    });

    const stats: MeterStats = {
        format: "pdf",
        engine: "opendataloader",
        mode: useHybrid ? "hybrid" : "native",
        backend: backendState,
        figureCount: outcome.figureCount,
    };
    return { exitCode: 0, stdout: renderReceipt(receipt), stderr: `${formatMeter(stats, elapsedMs)}\n` };
}

function buildSuccessReceipt(receipt: Omit<SuccessReceipt, "success">): SuccessReceipt {
    return { success: true, ...receipt };
}

/** Point markdown image references at the sidecar dir the images were written into. */
function rewriteImageLinks(markdown: string, images: KordocImage[], imagesDirName: string): string {
    let result = markdown;
    for (const image of images) {
        const fileName = basename(image.filename);
        const targets = new Set([image.filename, fileName]);
        for (const target of targets) {
            result = result.split(`](${target})`).join(`](${imagesDirName}/${fileName})`);
        }
    }
    return result;
}

function resolveUseHybrid(parsedArgv: ParsedArgv, engine: EngineConfig): boolean {
    if (engine.hybrid === "off") {
        return false;
    }
    if (parsedArgv.noHybrid) {
        return false;
    }
    return true;
}

async function parseRequest(options: { parsedArgv: ParsedArgv; stdin?: NodeJS.ReadableStream }): Promise<TranscribeRequest> {
    const payload = options.parsedArgv.payload ?? (await readStdin(options.stdin));
    if (!payload) {
        throw new TranscribeError("INVALID_INPUT", "transcribe-cli: expected a file path or a JSON object with an input field.");
    }

    return parsePayload(payload);
}

function parseArgv(argv: string[]): ParsedArgv {
    const parsed: ParsedArgv = { help: false, version: false, noHybrid: false };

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

        // `input` is the only meaningful processing field; other fields (e.g. the legacy
        // `hybrid`/`json` toggles) are ignored so old request shapes keep working.
        return { input: input.trim() };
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

function buildHelpText(): string {
    return [
        "transcribe-cli — agent-first document parser: one file in, one JSON receipt out.",
        "",
        "Give it a file path. The tool detects the format, routes it to the right engine,",
        "writes a markdown rendering and a structured JSON rendering to a per-run output",
        "directory, and prints a small JSON receipt on stdout pointing at those artifacts.",
        "Document content is never printed to stdout — read the artifact files instead.",
        "",
        "Usage:",
        "  transcribe-cli /path/to/file.pdf",
        "  transcribe-cli /path/to/report.hwp",
        "  transcribe-cli '{\"input\":\"/path/to/table.csv\"}'",
        "  printf '%s' '{\"input\":\"/path/to/paper.pdf\"}' | transcribe-cli",
        "",
        `Supported formats (auto-detected, no engine choice): ${SUPPORTED_FORMATS_SENTENCE}.`,
        "  .pdf                     -> opendataloader (OCR, complex tables, LaTeX formulas, figures)",
        "  .hwp .hwpx .hml/.hwpml   -> kordoc (Hancom office documents)",
        "  .docx .xls .xlsx         -> kordoc (Word / Excel)",
        "  .csv .tsv                -> built-in deterministic table parser",
        "",
        "Receipt (stdout, success):",
        "  { success, format, engine, status, input, outputDir,",
        "    artifacts: { markdown, json, images? }, metadata, warnings, elapsedMs }",
        "  status is \"degraded\" when the parse succeeded but content is partial/low-fidelity.",
        "",
        "Failure: exit code != 0 and { success: false, error: { code, message } } on stdout.",
        "  Codes: UNSUPPORTED_FORMAT, FILE_NOT_FOUND, PARSE_FAILED, ENCRYPTED_DOCUMENT,",
        "         INVALID_INPUT, URL_INPUT, EMPTY_INPUT, JAVA_MISSING, and BACKEND_NOT_INSTALLED /",
        "         BACKEND_START_FAILED / BACKEND_START_TIMEOUT / BACKEND_UNREACHABLE (PDF backend).",
        "",
        "Flags:",
        "  --help, -h       Show help",
        "  --version, -v    Show version",
        "",
        "Escape hatch (not part of the normal agent workflow):",
        "  --no-hybrid      PDF only: skip the AI backend (no OCR/formula enrichment)",
    ].join("\n");
}
