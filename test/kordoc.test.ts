import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the kordoc engine so the adapter's mapping is provable without real documents.
const parseMock = vi.fn();
vi.mock("kordoc", () => ({
    parse: (input: unknown, options: unknown) => parseMock(input, options),
}));

import { convertKordoc } from "../lib/kordoc.js";
import { TranscribeError } from "../lib/errors.js";
import type { KordocConvertOptions } from "../lib/types.js";

function options(overrides: Partial<KordocConvertOptions> = {}): KordocConvertOptions {
    return {
        inputPath: "/tmp/doc.hwp",
        buffer: Buffer.from("fake"),
        format: "hwp",
        ...overrides,
    };
}

function successResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        success: true,
        fileType: "hwp",
        markdown: "# 제목\n\n본문\n",
        blocks: [{ type: "heading", text: "제목" }],
        metadata: { title: "제목", author: "tester" },
        pageCount: 3,
        warnings: [],
        ...overrides,
    };
}

describe("convertKordoc", () => {
    beforeEach(() => {
        parseMock.mockReset();
    });

    it("maps a successful parse onto markdown + structured + metadata", async () => {
        parseMock.mockResolvedValueOnce(successResult());
        const outcome = await convertKordoc(options());
        expect(outcome.markdown).toContain("본문");
        expect(outcome.degraded).toBe(false);
        expect(outcome.metadata).toMatchObject({ title: "제목", author: "tester", pageCount: 3 });
        expect(outcome.structured).toMatchObject({ engine: "kordoc", fileType: "hwp", pageCount: 3 });
        expect(Array.isArray(outcome.structured.blocks)).toBe(true);
    });

    it("passes the original file path through for DRM/COM fallback", async () => {
        parseMock.mockResolvedValueOnce(successResult());
        await convertKordoc(options({ inputPath: "/tmp/문서.hwp" }));
        expect(parseMock.mock.calls[0][1]).toMatchObject({ filePath: "/tmp/문서.hwp" });
    });

    it("flags content-loss warnings as degraded but keeps minor warnings ok", async () => {
        parseMock.mockResolvedValueOnce(successResult({ warnings: [{ code: "SKIPPED_OLE", message: "embedded object skipped" }] }));
        const minor = await convertKordoc(options());
        expect(minor.degraded).toBe(false);
        expect(minor.warnings).toEqual([{ code: "SKIPPED_OLE", message: "embedded object skipped" }]);

        parseMock.mockResolvedValueOnce(successResult({ warnings: [{ code: "PARTIAL_PARSE", message: "section lost" }] }));
        const partial = await convertKordoc(options());
        expect(partial.degraded).toBe(true);
    });

    it("flags an empty-markdown or image-based result as degraded", async () => {
        parseMock.mockResolvedValueOnce(successResult({ markdown: "   \n" }));
        expect((await convertKordoc(options())).degraded).toBe(true);

        parseMock.mockResolvedValueOnce(successResult({ isImageBased: true }));
        expect((await convertKordoc(options())).degraded).toBe(true);
    });

    it("maps engine failure results onto structured error codes", async () => {
        parseMock.mockResolvedValueOnce({ success: false, fileType: "hwp", error: "DRM protected", code: "DRM_PROTECTED" });
        await expect(convertKordoc(options())).rejects.toMatchObject({ code: "ENCRYPTED_DOCUMENT" });

        // Even kordoc's own "unsupported format" is a parse failure here: the CLI already
        // recognized and routed the format, so the UNSUPPORTED_FORMAT class is reserved
        // for inputs the CLI itself rejects.
        parseMock.mockResolvedValueOnce({ success: false, fileType: "unknown", error: "bad format", code: "UNSUPPORTED_FORMAT" });
        await expect(convertKordoc(options())).rejects.toMatchObject({ code: "PARSE_FAILED" });

        parseMock.mockResolvedValueOnce({ success: false, fileType: "hwpx", error: "corrupt zip", code: "CORRUPTED" });
        await expect(convertKordoc(options())).rejects.toMatchObject({ code: "PARSE_FAILED" });
    });

    it("wraps thrown engine errors as PARSE_FAILED without stack traces", async () => {
        parseMock.mockRejectedValueOnce(new Error("boom\n  at somewhere"));
        const error = await convertKordoc(options()).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(TranscribeError);
        expect((error as TranscribeError).code).toBe("PARSE_FAILED");
        expect((error as TranscribeError).message).not.toMatch(/at somewhere/);
        expect((error as TranscribeError).message).toMatch(/doc\.hwp/);
    });
});
