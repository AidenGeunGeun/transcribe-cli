import { spawn } from "node:child_process";
import type { CommandResult, CommandRunner } from "../types.js";
import { TranscribeError, toTranscribeError } from "../errors.js";

export async function transcribeDocx(filePath: string, runner: CommandRunner = runCommand): Promise<string> {
    try {
        const result = await runner("pandoc", ["--from", "docx", "--to", "markdown", "--wrap=none", filePath]);

        if (result.exitCode !== 0) {
            const detail = cleanPandocMessage(result.stderr) || `exit code ${result.exitCode}`;
            throw new TranscribeError("PANDOC_FAILED", `transcribe-cli: pandoc could not convert the DOCX file: ${detail}`);
        }

        return normalizeMarkdown(result.stdout);
    } catch (error) {
        const typedError = error as NodeJS.ErrnoException;
        if (typedError?.code === "ENOENT") {
            throw new TranscribeError(
                "MISSING_PANDOC",
                "transcribe-cli: pandoc is required for DOCX files. Install it with: brew install pandoc",
            );
        }

        throw toTranscribeError(error, "PANDOC_FAILED");
    }
}

export function runCommand(command: string, args: string[]): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, {
            stdio: ["ignore", "pipe", "pipe"],
        });

        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];

        child.stdout.on("data", (chunk) => {
            stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        child.stderr.on("data", (chunk) => {
            stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        child.on("error", reject);
        child.on("close", (exitCode) => {
            resolve({
                stdout: Buffer.concat(stdoutChunks).toString("utf-8"),
                stderr: Buffer.concat(stderrChunks).toString("utf-8"),
                exitCode: exitCode ?? 1,
            });
        });
    });
}

function cleanPandocMessage(message: string): string {
    return message.replace(/\s+/g, " ").trim();
}

function normalizeMarkdown(markdown: string): string {
    return markdown.replace(/\r\n/g, "\n").trimEnd();
}
