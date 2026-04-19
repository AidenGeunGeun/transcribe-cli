import { describe, expect, it } from "vitest";
import { buildUnsupportedFormatMessage, detectFormat, detectSignature } from "../lib/format-detect.js";
import { buildFakeHwpBuffer, buildFakeZipBuffer } from "./helpers.js";

describe("format detection", () => {
    it("detects DOCX from a zip signature and Word markers", () => {
        const result = detectFormat({
            filePath: "report.docx",
            buffer: buildFakeZipBuffer(["[Content_Types].xml", "word/document.xml"]),
        });

        expect(result.format).toBe("docx");
        expect(result.signature).toBe("zip");
    });

    it("detects XLSX from zip contents even without an extension", () => {
        const result = detectFormat({
            filePath: "spreadsheet",
            buffer: buildFakeZipBuffer(["[Content_Types].xml", "xl/workbook.xml"]),
        });

        expect(result.format).toBe("xlsx");
        expect(result.signature).toBe("zip");
    });

    it("detects HWP from OLE magic bytes", () => {
        const result = detectFormat({
            filePath: "legacy.hwp",
            buffer: buildFakeHwpBuffer(),
        });

        expect(result.format).toBe("hwp");
        expect(detectSignature(buildFakeHwpBuffer())).toBe("ole");
    });

    it("detects PDF from magic bytes even when the extension is misleading", () => {
        const result = detectFormat({
            filePath: "notes.docx",
            buffer: Buffer.from("%PDF-1.7\n", "utf-8"),
        });

        expect(result.format).toBe("pdf");
        expect(result.signature).toBe("pdf");
    });

    it("detects raw images from magic bytes", () => {
        const result = detectFormat({
            filePath: "photo.bin",
            buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        });

        expect(result.format).toBe("image");
        expect(result.signature).toBe("png");
    });

    it("detects BMP from real magic bytes", () => {
        const result = detectFormat({
            filePath: "scan.bmp",
            buffer: Buffer.from([0x42, 0x4d, 0x10, 0x00, 0x00, 0x00]),
        });

        expect(result.format).toBe("image");
        expect(result.signature).toBe("bmp");
    });

    it("detects WebP from RIFF/WEBP magic bytes", () => {
        const result = detectFormat({
            filePath: "scan.webp",
            buffer: Buffer.from([
                0x52, 0x49, 0x46, 0x46,
                0x24, 0x00, 0x00, 0x00,
                0x57, 0x45, 0x42, 0x50,
                0x56, 0x50, 0x38, 0x20,
            ]),
        });

        expect(result.format).toBe("image");
        expect(result.signature).toBe("webp");
    });

    it("rejects GIF with a clear animated-format message", () => {
        const result = detectFormat({
            filePath: "animation.gif",
            buffer: Buffer.from("GIF89a", "ascii"),
        });

        expect(result.format).toBe("unknown");
        expect(result.signature).toBe("gif");
        expect(buildUnsupportedFormatMessage(result)).toContain("animated formats are not document inputs");
    });

    it("reports extension/signature mismatches clearly", () => {
        const result = detectFormat({
            filePath: "report.docx",
            buffer: Buffer.from("plain text", "utf-8"),
        });

        expect(result.format).toBe("unknown");
        expect(buildUnsupportedFormatMessage(result)).toContain("do not match the .docx extension");
    });
});
