import { describe, expect, it } from "vitest";
import { buildUnsupportedFormatMessage, detectFormat, detectSignature } from "../lib/format-detect.js";

function pdf(): Buffer {
    return Buffer.from("%PDF-1.7\nstuff", "utf-8");
}

describe("detectSignature", () => {
    it("recognizes a PDF header", () => {
        expect(detectSignature(pdf())).toBe("pdf");
    });

    it("recognizes zip and ole containers", () => {
        expect(detectSignature(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe("zip");
        expect(detectSignature(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("ole");
    });

    it("classifies delimited text as text and NUL-laden bytes as binary", () => {
        expect(detectSignature(Buffer.from("a,b,c\n1,2,3\n", "utf-8"))).toBe("text");
        expect(detectSignature(Buffer.from([0x61, 0x00, 0x62, 0x00]))).toBe("binary");
    });

    it("treats UTF-8 multibyte content as text", () => {
        expect(detectSignature(Buffer.from("이름,점수\n가,10\n", "utf-8"))).toBe("text");
    });
});

describe("detectFormat", () => {
    it("detects PDF by magic regardless of extension", () => {
        expect(detectFormat({ filePath: "/tmp/x.bin", buffer: pdf() }).format).toBe("pdf");
    });

    it("flags a .pdf extension whose bytes are not a PDF", () => {
        const result = detectFormat({ filePath: "/tmp/x.pdf", buffer: Buffer.from("not a pdf", "utf-8") });
        expect(result.format).toBe("unknown");
        expect(result.reason).toMatch(/do not match the .pdf extension/);
    });

    it("detects CSV and TSV by extension", () => {
        expect(detectFormat({ filePath: "/tmp/x.csv", buffer: Buffer.from("a,b\n1,2\n") }).format).toBe("csv");
        expect(detectFormat({ filePath: "/tmp/x.tsv", buffer: Buffer.from("a\tb\n1\t2\n") }).format).toBe("csv");
    });

    it("rejects a .csv whose contents look binary", () => {
        const result = detectFormat({ filePath: "/tmp/x.csv", buffer: Buffer.from([0x00, 0x01, 0x02, 0x00]) });
        expect(result.format).toBe("unknown");
    });

    it("returns a conversion hint for Word, HWP, and spreadsheets", () => {
        const docx = detectFormat({ filePath: "/tmp/x.docx", buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04]) });
        expect(docx.format).toBe("unknown");
        expect(docx.conversionHint).toMatch(/export it to PDF/);

        const xlsx = detectFormat({ filePath: "/tmp/x.xlsx", buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04]) });
        expect(xlsx.conversionHint).toMatch(/save it as CSV/);

        const hwp = detectFormat({ filePath: "/tmp/x.hwp", buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) });
        expect(hwp.conversionHint).toMatch(/export it to PDF/);
    });

    it("recognizes URLs as phase-gated", () => {
        expect(detectFormat({ filePath: "https://example.com/a.pdf", buffer: Buffer.alloc(0) }).format).toBe("url");
    });
});

describe("buildUnsupportedFormatMessage", () => {
    it("prefers the conversion hint when present", () => {
        const message = buildUnsupportedFormatMessage({
            format: "unknown",
            extension: "docx",
            signature: "zip",
            reason: ".docx is not supported directly",
            conversionHint: "export it to PDF from Word, then run that PDF",
        });
        expect(message).toMatch(/export it to PDF from Word/);
    });

    it("names supported inputs when there is no hint", () => {
        const message = buildUnsupportedFormatMessage({ format: "unknown", extension: "rtf", signature: "text" });
        expect(message).toMatch(/Supported inputs are PDF and CSV/);
    });
});
