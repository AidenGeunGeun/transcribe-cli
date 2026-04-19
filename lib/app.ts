import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { buildUnsupportedFormatMessage, detectFormat } from "./format-detect.js";
import { loadTranscribeConfig, resolveBackendConfig, resolveClassifyConfig, resolveRemoteVerifyConfig, resolveVerificationConfig } from "./config.js";
import { formatMeter } from "./meter.js";
import { transcribeDocx } from "./normalize/docx.js";
import { transcribeHwp } from "./normalize/hwp.js";
import { transcribeWithBridge } from "./normalize/image.js";
import { transcribePdfWithRouting } from "./normalize/pdf.js";
import { transcribeXlsx } from "./normalize/xlsx.js";
import { TranscribeError, toTranscribeError } from "./errors.js";
import { postProcessMarkdown } from "./postprocess.js";
import { getPackageVersion, resolvePackageRoot } from "./runtime.js";
import type { CliExecutionResult, RunCliOptions, SupportedFormat, TranscribeRequest } from "./types.js";

interface ParsedArgv {
    payload?: string;
    help: boolean;
    version: boolean;
    verify: boolean;
}

export async function runCli(options: RunCliOptions): Promise<CliExecutionResult> {
    const env = options.env ?? process.env;
    const packageRoot = options.packageRoot ?? resolvePackageRoot(import.meta.url, env);

    try {
        const parsedArgv = parseArgv(options.argv);

        if (parsedArgv.help) {
            return {
                exitCode: 0,
                stdout: `${buildHelpText()}\n`,
                stderr: "",
            };
        }

        if (parsedArgv.version) {
            return {
                exitCode: 0,
                stdout: `${getPackageVersion(packageRoot)}\n`,
                stderr: "",
            };
        }

        const loadedConfig = loadTranscribeConfig(packageRoot, env);
        const backendConfig = resolveBackendConfig(loadedConfig.config);
        const classifyConfig = resolveClassifyConfig(loadedConfig.config);
        const verificationConfig = resolveVerificationConfig(loadedConfig.config);
        const remoteConfig = resolveRemoteVerifyConfig(loadedConfig.config);

        const request = await parseRequest({
            parsedArgv,
            stdin: options.stdin,
        });

        if (/^https?:\/\//i.test(request.input)) {
            throw new TranscribeError("PHASE_GATED", "transcribe-cli: URL input is planned for a later phase, not yet implemented.");
        }

        const startTime = (options.now ?? Date.now)();
        const inputPath = resolveInputPath(request.input, options.cwd ?? process.cwd());
        assertInputFile(request.input, inputPath);
        const buffer = readFileSync(inputPath);
        const detected = detectFormat({ filePath: request.input, buffer });

        if (detected.format === "url") {
            throw new TranscribeError("PHASE_GATED", "transcribe-cli: URL input is planned for a later phase, not yet implemented.");
        }

        if (detected.format === "unknown") {
            throw new TranscribeError("UNSUPPORTED_FORMAT", buildUnsupportedFormatMessage(detected));
        }

        const bridgeResult = detected.format === "pdf"
            ? await transcribePdfWithRouting({
                filePath: inputPath,
                buffer,
                packageRoot,
                backend: backendConfig,
                classifyConfig,
                runner: options.bridgeRunner,
                onProgressLine: options.bridgeProgressWriter,
            })
            : detected.format === "image"
                ? await transcribeWithBridge({
                    filePath: inputPath,
                    packageRoot,
                    backend: backendConfig,
                    runner: options.bridgeRunner,
                    onProgressLine: options.bridgeProgressWriter,
                })
                : null;
        const rawMarkdown = bridgeResult
            ? bridgeResult.markdown
            : await transcribeByFormat({
                format: detected.format,
                inputPath,
                commandRunner: options.commandRunner,
            });
        const postProcessed = await postProcessMarkdown({
            format: detected.format,
            markdown: rawMarkdown,
            bridgeJsonPath: bridgeResult?.jsonPath,
            requestVerify: request.verify === true,
            env,
            packageRoot,
            verificationConfig,
            remoteConfig,
            fetchImpl: options.fetchImpl,
            cropRunner: options.cropRunner,
        });
        const elapsedMs = Math.max(0, (options.now ?? Date.now)() - startTime);
        const bridgeStderr = bridgeResult ? bridgeResult.stderr : "";

        return {
            exitCode: 0,
            stdout: withTrailingNewline(postProcessed.markdown),
            stderr: `${bridgeStderr}${formatMeter(detected.format, elapsedMs, postProcessed.stats, request.verify === true, bridgeResult?.pdfRouting)}\n`,
        };
    } catch (error) {
        const transcribeError = toTranscribeError(error);
        return {
            exitCode: transcribeError.exitCode,
            stdout: "",
            stderr: `${transcribeError.message}\n`,
        };
    }
}

async function transcribeByFormat(options: {
    format: SupportedFormat;
    inputPath: string;
    commandRunner?: RunCliOptions["commandRunner"];
}): Promise<string> {
    if (options.format === "docx") {
        return transcribeDocx(options.inputPath, options.commandRunner);
    }

    if (options.format === "xlsx") {
        return transcribeXlsx(options.inputPath);
    }

    return transcribeHwp(options.inputPath);
}

async function parseRequest(options: {
    parsedArgv: ParsedArgv;
    stdin?: NodeJS.ReadableStream;
}): Promise<TranscribeRequest> {
    const payload = options.parsedArgv.payload ?? await readStdin(options.stdin);
    if (!payload) {
        throw new TranscribeError(
            "INVALID_INPUT",
            "transcribe-cli: expected a file path or a JSON object with an input field.",
        );
    }

    const parsed = parsePayload(payload);
    return {
        ...parsed,
        verify: options.parsedArgv.verify || parsed.verify === true,
    };
}

function parseArgv(argv: string[]): ParsedArgv {
    const parsed: ParsedArgv = {
        help: false,
        version: false,
        verify: false,
    };

    for (const arg of argv) {
        if (arg === "--help" || arg === "-h") {
            parsed.help = true;
            continue;
        }

        if (arg === "--version" || arg === "-v") {
            parsed.version = true;
            continue;
        }

        if (arg === "--verify") {
            parsed.verify = true;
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
            throw new TranscribeError(
                "INVALID_INPUT",
                `transcribe-cli: invalid JSON input: ${error instanceof Error ? error.message : "unknown error"}`,
            );
        }

        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new TranscribeError("INVALID_INPUT", "transcribe-cli: JSON input must be an object.");
        }

        const input = (parsed as { input?: unknown }).input;
        if (typeof input !== "string" || input.trim().length === 0) {
            throw new TranscribeError("INVALID_INPUT", "transcribe-cli: JSON input must include a non-empty string `input` field.");
        }

        return {
            input: input.trim(),
            verify: (parsed as { verify?: unknown }).verify === true,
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

function resolveInputPath(input: string, cwd: string): string {
    return resolve(cwd, input);
}

function assertInputFile(originalInput: string, resolvedPath: string): void {
    if (!existsSync(resolvedPath)) {
        throw new TranscribeError("FILE_NOT_FOUND", `transcribe-cli: file not found: ${originalInput}`);
    }

    if (!statSync(resolvedPath).isFile()) {
        throw new TranscribeError("FILE_NOT_FOUND", `transcribe-cli: file not found: ${originalInput}`);
    }
}

function withTrailingNewline(value: string): string {
    return value.endsWith("\n") ? value : `${value}\n`;
}

function buildHelpText(): string {
    return [
        "transcribe-cli",
        "",
        "Turn supported local documents into markdown.",
        "Local verification markers are always on.",
        "PDF cross-page assembly runs by default.",
        "",
        "Usage:",
        "  transcribe-cli /path/to/file.docx",
        "  transcribe-cli '{\"input\":\"/path/to/file.xlsx\"}'",
        "  printf '%s' '{\"input\":\"/path/to/file.hwpx\"}' | transcribe-cli",
        "",
        "Supported:",
        "  .pdf",
        "  .docx, .xlsx, .hwp, .hwpx",
        "  document images (.png, .jpg, .jpeg, .tif, .tiff, .bmp, .webp)",
        "",
        "Recognized but not implemented yet:",
        "  URL input -> later phase",
        "",
        "Flags:",
        "  --help, -h       Show help",
        "  --version, -v    Show version",
        "  --verify         Retry flagged OCR regions through OpenRouter Gemini 2.5 Pro",
    ].join("\n");
}
