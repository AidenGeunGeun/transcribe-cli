import { describe, expect, it } from "vitest";
import { buildUnsupportedFormatMessage, detectFormat, detectSignature } from "../lib/format-detect.js";

function pdf(): Buffer {
    return Buffer.from("%PDF-1.7\nstuff", "utf-8");
}

function zip(): Buffer {
    return Buffer.from([0x50, 0x4b, 0x03, 0x04]);
}

function ole(): Buffer {
    return Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

describe("detectSignature", () => {
    it("recognizes a PDF header", () => {
        expect(detectSignature(pdf())).toBe("pdf");
    });

    it("recognizes zip and ole containers", () => {
        expect(detectSignature(zip())).toBe("zip");
        expect(detectSignature(ole())).toBe("ole");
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
    it("detects PDF by magic regardless of extension", async () => {
        const result = await detectFormat({ filePath: "/tmp/x.bin", buffer: pdf() });
        expect(result.format).toBe("pdf");
    });

    it("flags a .pdf extension whose bytes are not a PDF", async () => {
        const result = await detectFormat({ filePath: "/tmp/x.pdf", buffer: Buffer.from("not a pdf", "utf-8") });
        expect(result.format).toBe("unknown");
        expect(result.reason).toMatch(/do not match the .pdf extension/);
    });

    it("detects CSV and TSV by extension", async () => {
        expect((await detectFormat({ filePath: "/tmp/x.csv", buffer: Buffer.from("a,b\n1,2\n") })).format).toBe("csv");
        expect((await detectFormat({ filePath: "/tmp/x.tsv", buffer: Buffer.from("a\tb\n1\t2\n") })).format).toBe("csv");
    });

    it("rejects a .csv whose contents look binary", async () => {
        const result = await detectFormat({ filePath: "/tmp/x.csv", buffer: Buffer.from([0x00, 0x01, 0x02, 0x00]) });
        expect(result.format).toBe("unknown");
    });

    it("routes zip-container office formats by extension when zip sniffing is inconclusive", async () => {
        expect((await detectFormat({ filePath: "/tmp/x.docx", buffer: zip() })).format).toBe("docx");
        expect((await detectFormat({ filePath: "/tmp/x.xlsx", buffer: zip() })).format).toBe("xlsx");
        expect((await detectFormat({ filePath: "/tmp/x.hwpx", buffer: zip() })).format).toBe("hwpx");
    });

    it("routes ole-container office formats by extension when ole sniffing is inconclusive", async () => {
        expect((await detectFormat({ filePath: "/tmp/x.hwp", buffer: ole() })).format).toBe("hwp");
        expect((await detectFormat({ filePath: "/tmp/x.xls", buffer: ole() })).format).toBe("xls");
    });

    it("detects HWPML by extension and HWP 3.x by content signature", async () => {
        const hml = await detectFormat({ filePath: "/tmp/x.hml", buffer: Buffer.from("<?xml version=\"1.0\"?><HWPML/>", "utf-8") });
        expect(hml.format).toBe("hwpml");

        const hwp3 = await detectFormat({
            filePath: "/tmp/old-document",
            buffer: Buffer.from("HWP Document File V3.00 \u001a\u0001\u0002\u0003\u0004\u0005", "latin1"),
        });
        expect(hwp3.format).toBe("hwp");
    });

    it("still rejects PowerPoint with a conversion hint", async () => {
        const result = await detectFormat({ filePath: "/tmp/deck.pptx", buffer: zip() });
        expect(result.format).toBe("unknown");
        expect(result.conversionHint).toMatch(/export it to PDF/);
    });

    it("rejects legacy .doc with a save-as-docx hint", async () => {
        const result = await detectFormat({ filePath: "/tmp/old.doc", buffer: ole() });
        expect(result.format).toBe("unknown");
        expect(result.conversionHint).toMatch(/docx/);
    });

    it("recognizes URLs as phase-gated", async () => {
        const result = await detectFormat({ filePath: "https://example.com/a.pdf", buffer: Buffer.alloc(0) });
        expect(result.format).toBe("url");
    });
});

describe("buildUnsupportedFormatMessage", () => {
    it("keeps the conversion hint but still names what was received and what is supported", () => {
        const message = buildUnsupportedFormatMessage({
            format: "unknown",
            extension: "pptx",
            signature: "zip",
            reason: ".pptx is not supported directly",
            conversionHint: "export it to PDF, then run that PDF",
        });
        expect(message).toMatch(/export it to PDF/);
        expect(message).toMatch(/'\.pptx'/);
        expect(message).toMatch(/PDF, HWP, HWPX, HWPML, DOCX, XLS, XLSX, and CSV\/TSV/);
    });

    it("names the full supported set when there is no hint", () => {
        const message = buildUnsupportedFormatMessage({ format: "unknown", extension: "rtf", signature: "text" });
        expect(message).toMatch(/PDF, HWP, HWPX, HWPML, DOCX, XLS, XLSX, and CSV\/TSV/);
    });
});
