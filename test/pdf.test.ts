import { describe, expect, it } from "vitest";
import { buildConvertOptions } from "../lib/pdf.js";
import { DEFAULT_ENGINE_CONFIG, DEFAULT_IMAGES_CONFIG } from "../lib/config.js";
import type { PdfConvertOptions } from "../lib/types.js";

function baseOptions(overrides: Partial<PdfConvertOptions> = {}): PdfConvertOptions {
    return {
        inputPath: "/tmp/paper.pdf",
        asJson: false,
        useHybrid: false,
        engine: { ...DEFAULT_ENGINE_CONFIG },
        images: { ...DEFAULT_IMAGES_CONFIG },
        sidecarDir: "/tmp/paper.imgs",
        ...overrides,
    };
}

describe("buildConvertOptions", () => {
    it("requests markdown to stdout by default", () => {
        const options = buildConvertOptions(baseOptions());
        expect(options.format).toBe("markdown");
        expect(options.toStdout).toBe(true);
        expect(options.quiet).toBe(true);
        expect(options.hybrid).toBeUndefined();
    });

    it("requests json into an output dir (not stdout, which json does not support)", () => {
        const options = buildConvertOptions(baseOptions({ asJson: true }), "/tmp/json-out");
        expect(options.format).toBe("json");
        expect(options.outputDir).toBe("/tmp/json-out");
        expect(options.toStdout).toBeUndefined();
    });

    it("wires external image output to the sidecar dir", () => {
        const options = buildConvertOptions(baseOptions());
        expect(options.imageOutput).toBe("external");
        expect(options.imageDir).toBe("/tmp/paper.imgs");
    });

    it("omits imageDir for embedded image output", () => {
        const options = buildConvertOptions(baseOptions({ images: { output: "embedded", format: "png" } }));
        expect(options.imageOutput).toBe("embedded");
        expect(options.imageDir).toBeUndefined();
    });

    it("passes hybrid settings only when hybrid is enabled", () => {
        const options = buildConvertOptions(baseOptions({
            useHybrid: true,
            hybridUrl: "http://127.0.0.1:5002",
            engine: { ...DEFAULT_ENGINE_CONFIG, requestTimeoutMs: 30_000, hybridFallback: true },
        }));
        expect(options.hybrid).toBe("docling-fast");
        expect(options.hybridMode).toBe("full");
        expect(options.hybridUrl).toBe("http://127.0.0.1:5002");
        expect(options.hybridTimeout).toBe("30000");
        expect(options.hybridFallback).toBe(true);
    });

    it("omits hybridTimeout when requestTimeoutMs is zero", () => {
        const options = buildConvertOptions(baseOptions({ useHybrid: true, hybridUrl: "http://x" }));
        expect(options.hybridTimeout).toBeUndefined();
    });
});
