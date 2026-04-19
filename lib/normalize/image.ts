import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TranscribeError, toTranscribeError } from "../errors.js";
import type { BackendConfig, BridgeRunOptions, BridgeRunResult, BridgeRunner, CommandResult } from "../types.js";

const BRIDGE_UNAVAILABLE_EXIT_CODE = 2;
const BACKEND_UNREACHABLE_EXIT_CODE = 3;
const MODEL_MISSING_EXIT_CODE = 4;
const BRIDGE_FAILED_EXIT_CODE = 5;
const PDF_INVALID_EXIT_CODE = 6;
const PDF_ENCRYPTED_EXIT_CODE = 7;
const PROGRESS_LINE_PATTERN = /^transcribe-cli: page \d+\/\d+(?: failed: .+)?$/;
const JSON_PATH_PATTERN = /^transcribe-cli: json-result-path (.+)$/;

export async function transcribeWithBridge(options: {
    filePath: string;
    packageRoot: string;
    backend: BackendConfig;
    pageNumbers?: number[];
    runner?: BridgeRunner;
    onProgressLine?: (line: string) => void;
}): Promise<BridgeRunResult> {
    const pythonPath = join(options.packageRoot, ".venv", "bin", "python");
    if (!existsSync(pythonPath)) {
        throw buildBridgeSetupError();
    }

    const bridgePath = join(options.packageRoot, "python", "glmocr_bridge.py");
    if (!existsSync(bridgePath)) {
        throw new TranscribeError(
            "BRIDGE_UNAVAILABLE",
            "transcribe-cli: Python bridge is missing at python/glmocr_bridge.py.",
        );
    }

    try {
        const result = await (options.runner ?? runBridge)({
            pythonPath,
            bridgePath,
            inputPath: options.filePath,
            backend: options.backend,
            pageNumbers: options.pageNumbers,
            onProgressLine: options.onProgressLine,
        });

        if (result.exitCode !== 0) {
            throw toBridgeError(result);
        }

        return {
            markdown: normalizeMarkdown(result.stdout),
            stderr: result.stderr,
            jsonPath: extractJsonPath(result.stderr),
        };
    } catch (error) {
        const typedError = error as NodeJS.ErrnoException;
        if (typedError?.code === "ENOENT") {
            throw buildBridgeSetupError();
        }

        if (error instanceof TranscribeError) {
            throw error;
        }

        throw toTranscribeError(error, "BRIDGE_FAILED");
    }
}

export function runBridge(options: BridgeRunOptions): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
        const child = spawn(options.pythonPath, [
            options.bridgePath,
            options.inputPath,
            JSON.stringify({
                ...options.backend,
                ...(options.pageNumbers && options.pageNumbers.length > 0 ? { page_numbers: options.pageNumbers } : {}),
            }),
        ], {
            stdio: ["ignore", "pipe", "pipe"],
        });

        const stdoutChunks: Buffer[] = [];
        const stderrChunks: string[] = [];
        let stderrRemainder = "";

        child.stdout.on("data", (chunk) => {
            stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        child.stderr.on("data", (chunk) => {
            stderrRemainder += Buffer.isBuffer(chunk) ? chunk.toString("utf-8") : String(chunk);
            stderrRemainder = consumeStderrLines(stderrRemainder, stderrChunks, options.onProgressLine);
        });

        child.on("error", reject);
        child.on("close", (exitCode) => {
            if (stderrRemainder.length > 0) {
                consumeFinalStderrLine(stderrRemainder, stderrChunks, options.onProgressLine);
            }

            resolve({
                stdout: Buffer.concat(stdoutChunks).toString("utf-8"),
                stderr: stderrChunks.join(""),
                exitCode: exitCode ?? 1,
            });
        });
    });
}

function consumeStderrLines(
    text: string,
    stderrChunks: string[],
    onProgressLine: ((line: string) => void) | undefined,
): string {
    let remainder = text;

    while (true) {
        const newlineIndex = remainder.indexOf("\n");
        if (newlineIndex === -1) {
            return remainder;
        }

        const rawLine = remainder.slice(0, newlineIndex);
        remainder = remainder.slice(newlineIndex + 1);
        routeBridgeLine(`${rawLine}\n`, stderrChunks, onProgressLine);
    }
}

function consumeFinalStderrLine(
    text: string,
    stderrChunks: string[],
    onProgressLine: ((line: string) => void) | undefined,
): void {
    const normalized = text.endsWith("\n") ? text : `${text}\n`;
    routeBridgeLine(normalized, stderrChunks, onProgressLine);
}

function routeBridgeLine(
    line: string,
    stderrChunks: string[],
    onProgressLine: ((line: string) => void) | undefined,
): void {
    const normalized = line.replace(/\r\n/g, "\n").replace(/\r/g, "").trimEnd();
    if (normalized.length === 0) {
        return;
    }

    const finalLine = `${normalized}\n`;
    if (PROGRESS_LINE_PATTERN.test(normalized) && onProgressLine) {
        onProgressLine(finalLine);
        return;
    }

    stderrChunks.push(finalLine);
}

function toBridgeError(result: CommandResult): TranscribeError {
    const message = cleanBridgeMessage(result.stderr) || `transcribe-cli: bridge failed with exit code ${result.exitCode}.`;

    if (result.exitCode === BRIDGE_UNAVAILABLE_EXIT_CODE) {
        return new TranscribeError("BRIDGE_UNAVAILABLE", message);
    }

    if (result.exitCode === BACKEND_UNREACHABLE_EXIT_CODE) {
        return new TranscribeError("BACKEND_UNREACHABLE", message);
    }

    if (result.exitCode === MODEL_MISSING_EXIT_CODE) {
        return new TranscribeError("MODEL_MISSING", message);
    }

    if (result.exitCode === PDF_INVALID_EXIT_CODE) {
        return new TranscribeError("PDF_INVALID", message);
    }

    if (result.exitCode === PDF_ENCRYPTED_EXIT_CODE) {
        return new TranscribeError("PDF_ENCRYPTED", message);
    }

    if (result.exitCode === BRIDGE_FAILED_EXIT_CODE) {
        return new TranscribeError("BRIDGE_FAILED", message);
    }

    return new TranscribeError("BRIDGE_FAILED", message);
}

function cleanBridgeMessage(message: string): string {
    return message.replace(/\s+/g, " ").trim();
}

function extractJsonPath(stderr: string): string | undefined {
    for (const line of stderr.split("\n")) {
        const match = line.match(JSON_PATH_PATTERN);
        if (match) {
            return match[1]?.trim();
        }
    }

    return undefined;
}

function normalizeMarkdown(markdown: string): string {
    return markdown.replace(/\r\n/g, "\n").trimEnd();
}

function buildBridgeSetupError(): TranscribeError {
    return new TranscribeError(
        "BRIDGE_UNAVAILABLE",
        "transcribe-cli: Python bridge is not set up. Run `uv venv --python 3.12 --seed .venv`, then install `glmocr[selfhosted]`. See `AGENTS.md`.",
    );
}
