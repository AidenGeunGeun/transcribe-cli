import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Mock the engine so we can prove convertPdf's output handling without invoking Java.
const convertMock = vi.fn();
vi.mock("@opendataloader/pdf", () => ({
    convert: (input: string, options: Record<string, unknown>) => convertMock(input, options),
}));

import { convertPdf } from "../lib/pdf.js";
import { DEFAULT_ENGINE_CONFIG, DEFAULT_IMAGES_CONFIG } from "../lib/config.js";
import type { PdfConvertOptions } from "../lib/types.js";

let outputDir: string;

function options(overrides: Partial<PdfConvertOptions> = {}): PdfConvertOptions {
    return {
        inputPath: "/tmp/paper.pdf",
        stem: "paper",
        outputDir,
        useHybrid: false,
        engine: { ...DEFAULT_ENGINE_CONFIG },
        images: { output: "off", format: "png" },
        sidecarDir: join(outputDir, "paper.imgs"),
        ...overrides,
    };
}

describe("convertPdf output handling", () => {
    beforeEach(() => {
        convertMock.mockReset();
        outputDir = mkdtempSync(join(tmpdir(), "transcribe-test-out-"));
    });

    afterEach(() => {
        rmSync(outputDir, { recursive: true, force: true });
    });

    it("returns the artifact paths the engine wrote, normalized to the input stem", async () => {
        convertMock.mockImplementationOnce(async (_input: string, opts: Record<string, unknown>) => {
            writeFileSync(join(opts.outputDir as string, "paper.md"), "# Title\n");
            writeFileSync(join(opts.outputDir as string, "paper.json"), '{"file name":"paper.pdf"}');
            return "";
        });
        const outcome = await convertPdf(options());
        expect(outcome.markdownPath).toBe(join(outputDir, "paper.md"));
        expect(outcome.jsonPath).toBe(join(outputDir, "paper.json"));
        expect(convertMock.mock.calls[0][1]).toMatchObject({ format: ["markdown", "json"], outputDir });
    });

    it("renames engine-named artifacts to <stem>.<ext>", async () => {
        convertMock.mockImplementationOnce(async (_input: string, opts: Record<string, unknown>) => {
            writeFileSync(join(opts.outputDir as string, "paper_odl.md"), "# md\n");
            writeFileSync(join(opts.outputDir as string, "paper_odl.json"), "{}");
            return "";
        });
        const outcome = await convertPdf(options());
        expect(outcome.markdownPath).toBe(join(outputDir, "paper.md"));
        expect(existsSync(outcome.markdownPath)).toBe(true);
        expect(existsSync(outcome.jsonPath)).toBe(true);
    });

    it("extracts best-effort metadata (page count) from the JSON artifact", async () => {
        convertMock.mockImplementationOnce(async (_input: string, opts: Record<string, unknown>) => {
            writeFileSync(join(opts.outputDir as string, "paper.md"), "# md\n");
            writeFileSync(
                join(opts.outputDir as string, "paper.json"),
                JSON.stringify({ "file name": "paper.pdf", kids: [{ "page number": 1 }, { "page number": 7, kids: [] }] }),
            );
            return "";
        });
        const outcome = await convertPdf(options());
        expect(outcome.metadata).toMatchObject({ filename: "paper.pdf", pageCount: 7 });
    });

    it("fails clearly if the engine produced no JSON file", async () => {
        convertMock.mockImplementationOnce(async (_input: string, opts: Record<string, unknown>) => {
            writeFileSync(join(opts.outputDir as string, "paper.md"), "# md\n");
            return "";
        });
        await expect(convertPdf(options())).rejects.toThrow(/did not produce JSON/);
    });

    it("counts external figures written to the sidecar dir", async () => {
        convertMock.mockImplementationOnce(async (_input: string, opts: Record<string, unknown>) => {
            const sidecar = join(outputDir, "paper.imgs");
            writeFileSync(join(opts.outputDir as string, "paper.md"), "# md\n");
            writeFileSync(join(opts.outputDir as string, "paper.json"), "{}");
            writeFileSync(join(sidecar, "fig-1.png"), "x");
            writeFileSync(join(sidecar, "fig-2.png"), "y");
            writeFileSync(join(sidecar, "notes.txt"), "ignore me");
            return "";
        });
        const outcome = await convertPdf(options({ images: { ...DEFAULT_IMAGES_CONFIG } }));
        expect(outcome.figureCount).toBe(2);
    });
});
