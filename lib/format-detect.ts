import { extname } from "node:path";
import type { FileSignature, FormatDetectionResult, SupportedFormat } from "./types.js";

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const PDF_MAGIC = Buffer.from("%PDF-");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BMP_MAGIC = Buffer.from([0x42, 0x4d]);
const RIFF_MAGIC = Buffer.from("RIFF", "ascii");
const WEBP_MAGIC = Buffer.from("WEBP", "ascii");

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "tif", "tiff", "bmp", "webp"]);
const GIF_UNSUPPORTED_REASON = "gif is not supported - animated formats are not document inputs";

export function detectFormat(options: { filePath: string; buffer: Buffer }): FormatDetectionResult {
    const extension = normalizeExtension(options.filePath);
    const signature = detectSignature(options.buffer);
    const zipFormat = signature === "zip" ? detectZipContainer(options.buffer) : null;
    const hwpLike = signature === "ole" && looksLikeHwpOle(options.buffer);

    if (isUrlInput(options.filePath)) {
        return { format: "url", extension, signature };
    }

    if (signature === "pdf") {
        return { format: "pdf", extension, signature };
    }

    if (signature === "gif" || extension === "gif") {
        return {
            format: "unknown",
            extension,
            signature,
            reason: GIF_UNSUPPORTED_REASON,
        };
    }

    if (isImageSignature(signature)) {
        return { format: "image", extension, signature };
    }

    if (signature === "zip") {
        const zipBackedFormat = zipFormat ?? mapZipExtension(extension);
        if (zipBackedFormat) {
            return { format: zipBackedFormat, extension, signature };
        }
    }

    if (hwpLike || extension === "hwp") {
        if (signature === "ole" || hwpLike) {
            return { format: "hwp", extension, signature };
        }

        return {
            format: "unknown",
            extension,
            signature,
            reason: "the file contents do not match the .hwp extension",
        };
    }

    if (extension === "docx" || extension === "xlsx" || extension === "hwpx") {
        if (signature !== "zip") {
            return {
                format: "unknown",
                extension,
                signature,
                reason: `the file contents do not match the .${extension} extension`,
            };
        }

        return {
            format: extension,
            extension,
            signature,
        };
    }

    if (extension === "pdf") {
        return {
            format: "unknown",
            extension,
            signature,
            reason: "the file contents do not match the .pdf extension",
        };
    }

    if (extension && IMAGE_EXTENSIONS.has(extension)) {
        return isImageSignature(signature)
            ? { format: "image", extension, signature }
            : {
                format: "unknown",
                extension,
                signature,
                reason: `the file contents do not match the .${extension} extension`,
            };
    }

    return {
        format: zipFormat ?? (hwpLike ? "hwp" : "unknown"),
        extension,
        signature,
        reason: zipFormat ? undefined : "unsupported format",
    };
}

export function detectSignature(buffer: Buffer): FileSignature {
    if (buffer.length >= PDF_MAGIC.length && buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        return "pdf";
    }

    if (buffer.length >= PNG_MAGIC.length && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
        return "png";
    }

    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return "jpeg";
    }

    if (buffer.length >= 6) {
        const ascii = buffer.subarray(0, 6).toString("ascii");
        if (ascii === "GIF87a" || ascii === "GIF89a") {
            return "gif";
        }
    }

    if (buffer.length >= BMP_MAGIC.length && buffer.subarray(0, BMP_MAGIC.length).equals(BMP_MAGIC)) {
        return "bmp";
    }

    if (
        buffer.length >= 4
        && ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00)
            || (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
    ) {
        return "tiff";
    }

    if (
        buffer.length >= 12
        && buffer.subarray(0, RIFF_MAGIC.length).equals(RIFF_MAGIC)
        && buffer.subarray(8, 8 + WEBP_MAGIC.length).equals(WEBP_MAGIC)
    ) {
        return "webp";
    }

    if (buffer.length >= ZIP_MAGIC.length && buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) {
        return "zip";
    }

    if (buffer.length >= OLE_MAGIC.length && buffer.subarray(0, OLE_MAGIC.length).equals(OLE_MAGIC)) {
        return "ole";
    }

    return "unknown";
}

export function buildUnsupportedFormatMessage(result: FormatDetectionResult): string {
    if (result.reason && result.reason !== "unsupported format") {
        return `transcribe-cli: unsupported format - ${result.reason}.`;
    }

    if (result.extension) {
        return `transcribe-cli: unsupported format '.${result.extension}'. Supported formats are PDF, DOCX, XLSX, HWP, HWPX, and document images.`;
    }

    return "transcribe-cli: unsupported format. Supported formats are PDF, DOCX, XLSX, HWP, HWPX, and document images.";
}

function normalizeExtension(filePath: string): string | null {
    const rawExtension = extname(filePath).toLowerCase();
    return rawExtension.startsWith(".") && rawExtension.length > 1 ? rawExtension.slice(1) : null;
}

function mapZipExtension(extension: string | null): SupportedFormat | null {
    if (extension === "docx" || extension === "xlsx" || extension === "hwpx") {
        return extension;
    }

    return null;
}

function detectZipContainer(buffer: Buffer): SupportedFormat | null {
    const content = buffer.toString("latin1");

    if (
        content.includes("word/document.xml")
        || content.includes("word/")
        || content.includes("wordprocessingml.document.main+xml")
    ) {
        return "docx";
    }

    if (
        content.includes("xl/workbook.xml")
        || content.includes("xl/")
        || content.includes("spreadsheetml.sheet.main+xml")
    ) {
        return "xlsx";
    }

    if (
        content.includes("Contents/content.hpf")
        || content.includes("Contents/header.xml")
        || (content.includes("Contents/") && content.includes("version.xml"))
    ) {
        return "hwpx";
    }

    return null;
}

function looksLikeHwpOle(buffer: Buffer): boolean {
    const content = buffer.toString("latin1");
    return content.includes("HwpSummaryInformation") || content.includes("BodyText") || content.includes("FileHeader");
}

function isImageSignature(signature: FileSignature): boolean {
    return signature === "png" || signature === "jpeg" || signature === "tiff" || signature === "bmp" || signature === "webp";
}

function isUrlInput(value: string): boolean {
    return /^https?:\/\//i.test(value.trim());
}
