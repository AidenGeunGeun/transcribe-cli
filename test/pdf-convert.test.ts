import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

function options(overrides: Partial<PdfConvertOptions> = {}): PdfConvertOptions {
    return {
        inputPath: "/tmp/paper.pdf",
        asJson: false,
        useHybrid: false,
        engine: { ...DEFAULT_ENGINE_CONFIG },
        images: { output: "off", format: "png" },
        sidecarDir: "/tmp/unused.imgs",
        ...overrides,
    };
}

describe("convertPdf output handling", () => {
    beforeEach(() => {
        convertMock.mockReset();
    });

    it("returns the markdown string streamed from the engine", async () => {
        convertMock.mockResolvedValueOnce("# Title\n\nBody.\n");
        const outcome = await convertPdf(options());
        expect(outcome.output).toBe("# Title\n\nBody.\n");
        expect(convertMock.mock.calls[0][1]).toMatchObject({ format: "markdown", toStdout: true });
    });

    it("reads JSON back from the temp output dir (json has no stdout path)", async () => {
        convertMock.mockImplementationOnce(async (_input: string, opts: Record<string, unknown>) => {
            // Mimic the engine writing a .json file into the provided outputDir, returning empty stdout.
            writeFileSync(join(opts.outputDir as string, "paper.json"), '{"file name":"paper.pdf"}');
            return "";
        });
        const outcome = await convertPdf(options({ asJson: true }));
        expect(outcome.output).toContain('"file name":"paper.pdf"');
        const call = convertMock.mock.calls[0][1];
        expect(call.format).toBe("json");
        expect(typeof call.outputDir).toBe("string");
        expect(call.toStdout).toBeUndefined();
    });

    it("fails clearly if the engine produced no JSON file", async () => {
        convertMock.mockResolvedValueOnce("");
        await expect(convertPdf(options({ asJson: true }))).rejects.toThrow(/did not produce JSON/);
    });

    it("counts external figures written to the sidecar dir", async () => {
        const sidecar = mkdtempSync(join(tmpdir(), "transcribe-figs-"));
        try {
            convertMock.mockImplementationOnce(async () => {
                writeFileSync(join(sidecar, "fig-1.png"), "x");
                writeFileSync(join(sidecar, "fig-2.png"), "y");
                writeFileSync(join(sidecar, "notes.txt"), "ignore me");
                return "# md\n";
            });
            const outcome = await convertPdf(options({ images: { ...DEFAULT_IMAGES_CONFIG }, sidecarDir: sidecar }));
            expect(outcome.figureCount).toBe(2);
        } finally {
            rmSync(sidecar, { recursive: true, force: true });
        }
    });
});
