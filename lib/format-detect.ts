import { extname } from "node:path";
import { detectFormat as kordocSniffFormat, detectOle2Format, detectZipFormat } from "kordoc";
import type { FileSignature, FormatDetectionResult, SupportedFormat } from "./types.js";

const PDF_MAGIC = Buffer.from("%PDF-");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const CSV_EXTENSIONS = new Set(["csv", "tsv"]);
const ZIP_DOCUMENT_EXTENSIONS = new Set(["hwpx", "xlsx", "docx"]);
const OLE_DOCUMENT_EXTENSIONS = new Set(["hwp", "xls"]);
const HWPML_EXTENSIONS = new Set(["hml", "hwpml"]);

export const SUPPORTED_FORMATS_SENTENCE = "PDF, HWP, HWPX, HWPML, DOCX, XLS, XLSX, and CSV/TSV";

/**
 * Files we deliberately do not handle, mapped to the one-step conversion that makes
 * them work. (Word/HWP/Excel formats are handled natively and no longer appear here.)
 */
const CONVERSION_HINTS: Record<string, string> = {
    doc: "save it as .docx (or export to PDF), then run that file",
    ppt: "export it to PDF, then run that PDF",
    pptx: "export it to PDF, then run that PDF",
    png: "this is an image; export the source document to PDF instead",
    jpg: "this is an image; export the source document to PDF instead",
    jpeg: "this is an image; export the source document to PDF instead",
    tif: "this is an image; export the source document to PDF instead",
    tiff: "this is an image; export the source document to PDF instead",
    bmp: "this is an image; export the source document to PDF instead",
    webp: "this is an image; export the source document to PDF instead",
    gif: "this is an image; export the source document to PDF instead",
};

/**
 * Detect the input format from magic bytes first, extension as fallback. ZIP and OLE
 * containers are disambiguated by inspecting their internal structure (HWPX/XLSX/DOCX
 * are all ZIPs; HWP 5.x and XLS are both OLE2), via kordoc's detection helpers.
 */
export async function detectFormat(options: { filePath: string; buffer: Buffer }): Promise<FormatDetectionResult> {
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

    if (signature === "zip") {
        const zipFormat = await sniffZipFormat(options.buffer);
        if (zipFormat !== "unknown") {
            return { format: zipFormat, extension, signature };
        }
        if (extension !== null && ZIP_DOCUMENT_EXTENSIONS.has(extension)) {
            return { format: extension as SupportedFormat, extension, signature };
        }
        return unsupported(extension, signature, "the ZIP container is not a recognized document type");
    }

    if (signature === "ole") {
        const oleFormat = sniffOle2Format(options.buffer);
        if (oleFormat !== "unknown") {
            return { format: oleFormat, extension, signature };
        }
        if (extension !== null && OLE_DOCUMENT_EXTENSIONS.has(extension)) {
            return { format: extension as SupportedFormat, extension, signature };
        }
        return unsupported(extension, signature, "the OLE container is not a recognized document type");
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

    if (extension !== null && HWPML_EXTENSIONS.has(extension) && signature === "text") {
        return { format: "hwpml", extension, signature };
    }

    // Last sniff: kordoc recognizes HWP 3.x and HWPML by content signature.
    const sniffed = sniffKordocFormat(options.buffer);
    if (sniffed !== null) {
        return { format: sniffed, extension, signature };
    }

    return unsupported(extension, signature, "unsupported format");
}

async function sniffZipFormat(buffer: Buffer): Promise<SupportedFormat | "unknown"> {
    try {
        return await detectZipFormat(toArrayBuffer(buffer));
    } catch {
        return "unknown";
    }
}

function sniffOle2Format(buffer: Buffer): SupportedFormat | "unknown" {
    try {
        return detectOle2Format(toArrayBuffer(buffer));
    } catch {
        return "unknown";
    }
}

function sniffKordocFormat(buffer: Buffer): SupportedFormat | null {
    try {
        const sniffed = kordocSniffFormat(toArrayBuffer(buffer));
        if (sniffed === "hwp3") {
            return "hwp";
        }
        if (sniffed === "hwpml") {
            return "hwpml";
        }
        return null;
    } catch {
        return null;
    }
}

function unsupported(extension: string | null, signature: FileSignature, reason: string): FormatDetectionResult {
    if (extension !== null && extension in CONVERSION_HINTS) {
        return {
            format: "unknown",
            extension,
            signature,
            reason: `.${extension} is not supported directly`,
            conversionHint: CONVERSION_HINTS[extension],
        };
    }
    return { format: "unknown", extension, signature, reason };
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
        const received = result.extension ? `'.${result.extension}'` : "this file";
        return `transcribe-cli: unsupported format ${received} - ${result.conversionHint}. Supported inputs are ${SUPPORTED_FORMATS_SENTENCE}.`;
    }

    if (result.reason && result.reason !== "unsupported format") {
        return `transcribe-cli: unsupported format - ${result.reason}. Supported inputs are ${SUPPORTED_FORMATS_SENTENCE}.`;
    }

    if (result.extension) {
        return `transcribe-cli: unsupported format '.${result.extension}'. Supported inputs are ${SUPPORTED_FORMATS_SENTENCE}.`;
    }

    return `transcribe-cli: unsupported format. Supported inputs are ${SUPPORTED_FORMATS_SENTENCE}.`;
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

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function normalizeExtension(filePath: string): string | null {
    const rawExtension = extname(filePath).toLowerCase();
    return rawExtension.startsWith(".") && rawExtension.length > 1 ? rawExtension.slice(1) : null;
}

function isUrlInput(value: string): boolean {
    return /^https?:\/\//i.test(value.trim());
}
