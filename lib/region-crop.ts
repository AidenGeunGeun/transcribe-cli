import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TranscribeError } from "./errors.js";
import type { CommandResult, RegionCropOptions } from "./types.js";

export async function cropRegionWithPython(options: RegionCropOptions): Promise<Buffer> {
    const pythonPath = join(options.packageRoot, ".venv", "bin", "python");
    const cropScriptPath = join(options.packageRoot, "python", "crop_region.py");

    if (!existsSync(pythonPath) || !existsSync(cropScriptPath)) {
        throw new TranscribeError(
            "BRIDGE_UNAVAILABLE",
            "transcribe-cli: region cropping is unavailable because the Python bridge is not fully set up. See packages/transcribe-cli/AGENTS.md.",
        );
    }

    const tempDirectory = mkdtempSync(join(tmpdir(), "transcribe-cli-crop-"));
    const outputPath = join(tempDirectory, "region.png");

    try {
        const result = await runCropCommand({
            pythonPath,
            cropScriptPath,
            inputPath: options.sourcePath,
            pageIndex: options.pageIndex,
            bbox: options.bbox,
            outputPath,
        });

        if (result.exitCode !== 0) {
            throw new TranscribeError("REMOTE_VERIFY_FAILED", cleanMessage(result.stderr) || "transcribe-cli: region crop failed.");
        }

        if (!existsSync(outputPath)) {
            throw new TranscribeError("REMOTE_VERIFY_FAILED", "transcribe-cli: region crop did not produce an output image.");
        }

        return readFileSync(outputPath);
    } finally {
        rmSync(tempDirectory, { recursive: true, force: true });
    }
}

function runCropCommand(options: {
    pythonPath: string;
    cropScriptPath: string;
    inputPath: string;
    pageIndex: number;
    bbox: number[];
    outputPath: string;
}): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
        const child = spawn(
            options.pythonPath,
            [
                options.cropScriptPath,
                options.inputPath,
                String(options.pageIndex),
                JSON.stringify(options.bbox),
                options.outputPath,
            ],
            { stdio: ["ignore", "ignore", "pipe"] },
        );

        const stderrChunks: Buffer[] = [];
        child.stderr.on("data", (chunk) => {
            stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        child.on("error", reject);
        child.on("close", (exitCode) => {
            resolve({
                stdout: "",
                stderr: Buffer.concat(stderrChunks).toString("utf-8"),
                exitCode: exitCode ?? 1,
            });
        });
    });
}

function cleanMessage(message: string): string {
    return message.replace(/\s+/g, " ").trim();
}
