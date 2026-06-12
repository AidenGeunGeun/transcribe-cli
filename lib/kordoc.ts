import { basename } from "node:path";
import { parse, type ParseResult, type ParseWarning } from "kordoc";
import { TranscribeError } from "./errors.js";
import type { KordocConvertOptions, KordocOutcome, ReceiptWarning } from "./types.js";

/**
 * Warning codes that mean the parse succeeded but the extracted content is partial or
 * low-fidelity. These flip the receipt status to "degraded" so an agent can branch on
 * it without reading the artifact.
 */
const DEGRADED_WARNING_CODES = new Set([
    "NEEDS_OCR",
    "OCR_FALLBACK",
    "PARTIAL_PARSE",
    "TRUNCATED_TABLE",
    "BROKEN_ZIP_RECOVERY",
    "LENIENT_CFB_RECOVERY",
]);

/**
 * Parse an office/HWP document with kordoc (HWP, HWPX, HWPML, DOCX, XLS, XLSX).
 * kordoc reports failures as a result object; this adapter maps them onto the CLI's
 * structured error codes.
 */
export async function convertKordoc(options: KordocConvertOptions): Promise<KordocOutcome> {
    let result: ParseResult;
    try {
        result = await parse(options.buffer, { filePath: options.inputPath });
    } catch (error) {
        throw translateKordocError(options.inputPath, error instanceof Error ? error.message : String(error));
    }

    if (!result.success) {
        throw translateKordocError(options.inputPath, result.error, result.code);
    }

    const warnings = normalizeWarnings(result.warnings ?? []);
    const markdown = result.markdown ?? "";
    const degraded =
        result.isImageBased === true ||
        markdown.trim().length === 0 ||
        warnings.some((warning) => warning.code !== undefined && DEGRADED_WARNING_CODES.has(warning.code));

    const metadata: Record<string, unknown> = pruneUndefined({
        ...(result.metadata ?? {}),
        pageCount: result.pageCount ?? result.metadata?.pageCount,
    });

    const structured: Record<string, unknown> = pruneUndefined({
        engine: "kordoc",
        fileType: result.fileType,
        pageCount: result.pageCount,
        isImageBased: result.isImageBased,
        metadata: result.metadata,
        outline: result.outline,
        warnings: result.warnings,
        blocks: result.blocks,
    });

    return {
        markdown,
        structured,
        metadata,
        warnings,
        degraded,
        images: (result.images ?? []).map((image) => ({ filename: image.filename, data: image.data })),
    };
}

function normalizeWarnings(warnings: ParseWarning[]): ReceiptWarning[] {
    return warnings.map((warning) =>
        pruneUndefined({ code: warning.code, message: warning.message, page: warning.page }) as unknown as ReceiptWarning,
    );
}

function translateKordocError(inputPath: string, message: string, kordocCode?: string): TranscribeError {
    const file = basename(inputPath);
    const code = mapKordocCode(kordocCode);
    return new TranscribeError(code, `transcribe-cli: kordoc could not parse ${file}: ${firstLine(message)}`);
}

/**
 * Map kordoc failure codes onto the CLI's error classes. By the time kordoc runs, the
 * format was already recognized and routed, so even kordoc's own "unsupported format"
 * is a parse failure of a recognized format — never the CLI's UNSUPPORTED_FORMAT class.
 */
function mapKordocCode(kordocCode?: string): string {
    switch (kordocCode) {
        case "ENCRYPTED":
        case "DRM_PROTECTED":
            return "ENCRYPTED_DOCUMENT";
        default:
            return "PARSE_FAILED";
    }
}

function firstLine(message: string): string {
    return message.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "parse failed";
}

function pruneUndefined(record: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
        if (value !== undefined) {
            result[key] = value;
        }
    }
    return result;
}
