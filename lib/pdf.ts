import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convert, type ConvertOptions } from "@opendataloader/pdf";
import { TranscribeError } from "./errors.js";
import type { ConvertOutcome, PdfConvertOptions } from "./types.js";

const IMAGE_FILE_PATTERN = /\.(png|jpe?g)$/i;

/**
 * Build the opendataloader-pdf option set for a single conversion.
 *
 * Markdown is streamed back via --to-stdout. JSON does NOT support --to-stdout
 * (the engine returns an empty string), so JSON conversions write to a directory
 * and the file is read back; pass jsonOutputDir in that case.
 *
 * Pure and exported so the argument mapping can be unit-tested without the engine.
 */
export function buildConvertOptions(options: PdfConvertOptions, jsonOutputDir?: string): ConvertOptions {
    const convertOptions: ConvertOptions = {
        format: options.asJson ? "json" : "markdown",
        quiet: true,
        imageOutput: options.images.output,
        imageFormat: options.images.format,
    };

    if (options.asJson) {
        if (jsonOutputDir) {
            convertOptions.outputDir = jsonOutputDir;
        }
    } else {
        convertOptions.toStdout = true;
    }

    if (options.images.output === "external") {
        convertOptions.imageDir = options.sidecarDir;
    }

    if (options.useHybrid) {
        convertOptions.hybrid = options.engine.hybrid;
        convertOptions.hybridMode = options.engine.hybridMode;
        if (options.hybridUrl) {
            convertOptions.hybridUrl = options.hybridUrl;
        }
        if (options.engine.requestTimeoutMs > 0) {
            convertOptions.hybridTimeout = String(options.engine.requestTimeoutMs);
        }
        if (options.engine.hybridFallback) {
            convertOptions.hybridFallback = true;
        }
    }

    return convertOptions;
}

export async function convertPdf(options: PdfConvertOptions): Promise<ConvertOutcome> {
    if (options.images.output === "external") {
        mkdirSync(options.sidecarDir, { recursive: true });
    }

    const output = options.asJson ? await convertToJson(options) : await convertToMarkdown(options);
    const figureCount = options.images.output === "external" ? countFigures(options.sidecarDir) : 0;
    return { output, figureCount };
}

async function convertToMarkdown(options: PdfConvertOptions): Promise<string> {
    try {
        const result = await convert(options.inputPath, buildConvertOptions(options));
        return result ?? "";
    } catch (error) {
        throw translateConvertError(error);
    }
}

async function convertToJson(options: PdfConvertOptions): Promise<string> {
    const jsonDir = mkdtempSync(join(tmpdir(), "transcribe-cli-json-"));
    try {
        await convert(options.inputPath, buildConvertOptions(options, jsonDir));
        return readJsonOutput(jsonDir);
    } catch (error) {
        throw translateConvertError(error);
    } finally {
        rmSync(jsonDir, { recursive: true, force: true });
    }
}

function readJsonOutput(directory: string): string {
    const jsonFile = readdirSync(directory).find((name) => name.toLowerCase().endsWith(".json"));
    if (!jsonFile) {
        throw new TranscribeError("CONVERT_FAILED", "transcribe-cli: the engine did not produce JSON output.");
    }
    return readFileSync(join(directory, jsonFile), "utf-8");
}

function countFigures(directory: string): number {
    try {
        return readdirSync(directory).filter((name) => IMAGE_FILE_PATTERN.test(name)).length;
    } catch {
        return 0;
    }
}

function translateConvertError(error: unknown): TranscribeError {
    if (error instanceof TranscribeError) {
        return error;
    }

    const message = error instanceof Error ? error.message : String(error);
    const firstLine = message.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "conversion failed";

    if (/'java' command not found|java.*not found|ENOENT.*java/i.test(message)) {
        return new TranscribeError(
            "JAVA_MISSING",
            "transcribe-cli: Java is required but was not found. Install a JDK 11+ (e.g. from Adoptium) and try again.",
        );
    }

    if (/encrypted|password/i.test(message)) {
        return new TranscribeError(
            "ENCRYPTED_PDF",
            "transcribe-cli: the PDF appears to be encrypted. Decrypt it first (e.g. qpdf --decrypt in.pdf out.pdf) and retry.",
        );
    }

    if (/ECONNREFUSED|hybrid.*(connect|refused|unreachable)/i.test(message)) {
        return new TranscribeError(
            "BACKEND_UNREACHABLE",
            "transcribe-cli: lost contact with the hybrid backend mid-conversion. Retry, or rerun with --no-hybrid.",
        );
    }

    return new TranscribeError("CONVERT_FAILED", `transcribe-cli: ${firstLine}`);
}
