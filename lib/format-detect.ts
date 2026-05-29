import { extname } from "node:path";
import type { FileSignature, FormatDetectionResult } from "./types.js";

const PDF_MAGIC = Buffer.from("%PDF-");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const CSV_EXTENSIONS = new Set(["csv", "tsv"]);

/**
 * Files we deliberately do not handle, mapped to the one-step conversion that makes
 * them work. Word/HWP export to PDF; spreadsheets save as CSV.
 */
const CONVERSION_HINTS: Record<string, string> = {
    doc: "export it to PDF from Word, then run that PDF",
    docx: "export it to PDF from Word, then run that PDF",
    hwp: "export it to PDF from the HWP app, then run that PDF",
    hwpx: "export it to PDF from the HWP app, then run that PDF",
    ppt: "export it to PDF, then run that PDF",
    pptx: "export it to PDF, then run that PDF",
    xls: "save it as CSV, then run that CSV",
    xlsx: "save it as CSV, then run that CSV",
    png: "this is an image; export the source document to PDF instead",
    jpg: "this is an image; export the source document to PDF instead",
    jpeg: "this is an image; export the source document to PDF instead",
    tif: "this is an image; export the source document to PDF instead",
    tiff: "this is an image; export the source document to PDF instead",
    bmp: "this is an image; export the source document to PDF instead",
    webp: "this is an image; export the source document to PDF instead",
    gif: "this is an image; export the source document to PDF instead",
};

export function detectFormat(options: { filePath: string; buffer: Buffer }): FormatDetectionResult {
    const extension = normalizeExtension(options.filePath);
    const signature = detectSignature(options.buffer);

    if (isUrlInput(options.filePath)) {
        return { format: "url", extension, signature };
    }

    if (signature === "pdf") {
        return { format: "pdf", extension, signature };
    }

    if (extension === "pdf") {
        return {
            format: "unknown",
            extension,
            signature,
            reason: "the file contents do not match the .pdf extension",
        };
    }

    if (extension !== null && CSV_EXTENSIONS.has(extension)) {
        if (signature === "binary") {
            return {
                format: "unknown",
                extension,
                signature,
                reason: `the .${extension} file looks binary, not delimited text`,
            };
        }
        return { format: "csv", extension, signature };
    }

    if (extension !== null && extension in CONVERSION_HINTS) {
        return {
            format: "unknown",
            extension,
            signature,
            reason: `.${extension} is not supported directly`,
            conversionHint: CONVERSION_HINTS[extension],
        };
    }

    return {
        format: "unknown",
        extension,
        signature,
        reason: "unsupported format",
    };
}

export function detectSignature(buffer: Buffer): FileSignature {
    if (buffer.length >= PDF_MAGIC.length && buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        return "pdf";
    }

    if (buffer.length >= ZIP_MAGIC.length && buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) {
        return "zip";
    }

    if (buffer.length >= OLE_MAGIC.length && buffer.subarray(0, OLE_MAGIC.length).equals(OLE_MAGIC)) {
        return "ole";
    }

    if (buffer.length === 0) {
        return "unknown";
    }

    return looksLikeText(buffer) ? "text" : "binary";
}

export function buildUnsupportedFormatMessage(result: FormatDetectionResult): string {
    if (result.conversionHint) {
        return `transcribe-cli: unsupported format - ${result.conversionHint}.`;
    }

    if (result.reason && result.reason !== "unsupported format") {
        return `transcribe-cli: unsupported format - ${result.reason}.`;
    }

    if (result.extension) {
        return `transcribe-cli: unsupported format '.${result.extension}'. Supported inputs are PDF and CSV.`;
    }

    return "transcribe-cli: unsupported format. Supported inputs are PDF and CSV.";
}

/**
 * Heuristic text test over the leading bytes: no NUL bytes and a low share of
 * non-printable control characters. UTF-8 multibyte sequences (CJK, etc.) are
 * high-bit and counted as printable, so this does not reject non-Latin CSVs.
 */
function looksLikeText(buffer: Buffer): boolean {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    let suspicious = 0;
    for (const byte of sample) {
        if (byte === 0) {
            return false;
        }
        const isPrintable = byte >= 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
        if (!isPrintable && byte < 0x80) {
            suspicious += 1;
        }
    }
    return suspicious / sample.length < 0.1;
}

function normalizeExtension(filePath: string): string | null {
    const rawExtension = extname(filePath).toLowerCase();
    return rawExtension.startsWith(".") && rawExtension.length > 1 ? rawExtension.slice(1) : null;
}

function isUrlInput(value: string): boolean {
    return /^https?:\/\//i.test(value.trim());
}
