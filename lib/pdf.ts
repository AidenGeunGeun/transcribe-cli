import { mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { convert, type ConvertOptions } from "@opendataloader/pdf";
import { TranscribeError } from "./errors.js";
import type { PdfConvertOptions, PdfConvertOutcome } from "./types.js";

const IMAGE_FILE_PATTERN = /\.(png|jpe?g)$/i;

/**
 * Build the opendataloader-pdf option set for a single conversion. One engine run
 * produces both renderings (markdown + structured JSON) into the per-run output
 * directory; nothing is streamed to stdout.
 *
 * Pure and exported so the argument mapping can be unit-tested without the engine.
 */
export function buildConvertOptions(options: PdfConvertOptions): ConvertOptions {
    const convertOptions: ConvertOptions = {
        format: ["markdown", "json"],
        outputDir: options.outputDir,
        quiet: true,
        imageOutput: options.images.output,
        imageFormat: options.images.format,
    };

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

export async function convertPdf(options: PdfConvertOptions): Promise<PdfConvertOutcome> {
    if (options.images.output === "external") {
        mkdirSync(options.sidecarDir, { recursive: true });
    }

    try {
        await convert(options.inputPath, buildConvertOptions(options));
    } catch (error) {
        throw translateConvertError(error);
    }

    const markdownPath = claimArtifact(options.outputDir, options.stem, "md");
    const jsonPath = claimArtifact(options.outputDir, options.stem, "json");
    const figureCount = options.images.output === "external" ? countFigures(options.sidecarDir) : 0;
    return { markdownPath, jsonPath, figureCount, metadata: extractPdfMetadata(jsonPath) };
}

/**
 * Find the engine-written artifact with the given extension in the output dir and
 * normalize its name to <stem>.<ext>. Fails clearly if the engine wrote nothing.
 */
function claimArtifact(outputDir: string, stem: string, extension: "md" | "json"): string {
    const wanted = `${stem}.${extension}`;
    const wantedPath = join(outputDir, wanted);

    const candidates = readdirSync(outputDir).filter((name) => name.toLowerCase().endsWith(`.${extension}`));
    if (candidates.includes(wanted)) {
        return wantedPath;
    }
    if (candidates.length === 0) {
        throw new TranscribeError("PARSE_FAILED", `transcribe-cli: the engine did not produce ${extension === "md" ? "markdown" : "JSON"} output.`);
    }
    renameSync(join(outputDir, candidates[0] as string), wantedPath);
    return wantedPath;
}

/**
 * Best-effort document metadata from the engine's JSON output: page count (max page
 * number seen in the tree) plus any obvious top-level document fields. Never throws.
 */
function extractPdfMetadata(jsonPath: string): Record<string, unknown> {
    try {
        const parsed: unknown = JSON.parse(readFileSync(jsonPath, "utf-8"));
        const metadata: Record<string, unknown> = {};

        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const record = parsed as Record<string, unknown>;
            for (const key of ["title", "author", "creator", "file name", "filename"]) {
                const value = record[key];
                if (typeof value === "string" && value.length > 0) {
                    metadata[key === "file name" ? "filename" : key] = value;
                }
            }
        }

        const pageCount = maxPageNumber(parsed, 0, { nodes: 0 });
        if (pageCount > 0) {
            metadata.pageCount = pageCount;
        }
        return metadata;
    } catch {
        return {};
    }
}

const MAX_METADATA_SCAN_NODES = 200_000;

function maxPageNumber(node: unknown, best: number, budget: { nodes: number }): number {
    if (budget.nodes >= MAX_METADATA_SCAN_NODES || node === null || typeof node !== "object") {
        return best;
    }
    budget.nodes += 1;

    if (Array.isArray(node)) {
        for (const child of node) {
            best = maxPageNumber(child, best, budget);
        }
        return best;
    }

    const record = node as Record<string, unknown>;
    const page = record["page number"] ?? record.page;
    if (typeof page === "number" && Number.isFinite(page) && page > best) {
        best = page;
    }
    for (const value of Object.values(record)) {
        if (value !== null && typeof value === "object") {
            best = maxPageNumber(value, best, budget);
        }
    }
    return best;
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
            "ENCRYPTED_DOCUMENT",
            "transcribe-cli: the PDF appears to be encrypted. Decrypt it first (e.g. qpdf --decrypt in.pdf out.pdf) and retry.",
        );
    }

    if (/ECONNREFUSED|hybrid.*(connect|refused|unreachable)/i.test(message)) {
        return new TranscribeError(
            "BACKEND_UNREACHABLE",
            "transcribe-cli: lost contact with the hybrid backend mid-conversion. Retry, or rerun with --no-hybrid.",
        );
    }

    return new TranscribeError("PARSE_FAILED", `transcribe-cli: ${firstLine}`);
}
