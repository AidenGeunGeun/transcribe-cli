import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BACKEND_CONFIG, DEFAULT_CLASSIFY_CONFIG } from "../lib/config.js";
import { loadBridgeMetadata } from "../lib/bridge-metadata.js";
import { analyzeMathDensity, planPdfRoutes } from "../lib/pdf-routing.js";
import { transcribePdfWithRouting } from "../lib/normalize/pdf.js";
import {
    createTempDir,
    removeTempDir,
    writeBridgeMetadataFixture,
    writeMockPythonBridgeLayout,
    writePdfFixture,
} from "./helpers.js";

describe("pdf routing", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("scores math-heavy native extraction above clean prose", () => {
        const mathPage = [
            "## Scaled Dot-Product Attention",
            "We compute the matrix of outputs as:",
            "Attention(Q, K, V) = softmax(QK^T / √d_k)V",
            "PE(pos, 2i) = sin(pos / 10000^(2i / d_model))",
            "For β and ϵ we keep the same notation as the paper.",
        ].join("\n\n");
        const prosePage = [
            "## Field Notes",
            "The archive preserves letters, notebooks, and travel diaries from the mission crew.",
            "Each page is plain narrative prose with complete sentences, short quotations, and no equations.",
            "Readers can follow the story from start to finish without tables, symbols, or variable names.",
        ].join("\n\n");

        expect(analyzeMathDensity(mathPage).score).toBeGreaterThan(DEFAULT_CLASSIFY_CONFIG.math_density_threshold);
        expect(analyzeMathDensity(prosePage).score).toBeLessThan(DEFAULT_CLASSIFY_CONFIG.math_density_threshold);
    });

    it("routes math-heavy, near-empty, and extractor-flagged pages back to OCR", () => {
        const planned = planPdfRoutes({
            pageCount: 4,
            requestedNativePageIndices: [0, 1, 2],
            classifierOcrPageIndices: [3],
            extractedPages: [
                {
                    page: 0,
                    markdown: "A calm prose page with complete sentences and no equations anywhere in the body.",
                    needsOcr: false,
                },
                {
                    page: 1,
                    markdown: "Attention(Q, K, V) = softmax(QK^T / √d_k)V\n\nPE(pos, 2i) = sin(pos / 10000^(2i / d_model))",
                    needsOcr: false,
                },
                {
                    page: 2,
                    markdown: "tiny",
                    needsOcr: false,
                },
            ],
            extractionOcrPageNumbers: [3],
            mathThreshold: DEFAULT_CLASSIFY_CONFIG.math_density_threshold,
        });

        expect(planned.nativePageIndices).toEqual([0]);
        expect(planned.mathEscalatedPageIndices).toEqual([1]);
        expect(planned.fallbackOcrPageIndices).toEqual([2]);
        expect(planned.ocrPageIndices).toEqual([1, 2, 3]);
    });

    it("merges native pages with OCR subset metadata in page order", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const packageRoot = createFakePackageRoot(directory);
        const filePath = writePdfFixture(directory, "hybrid.pdf");
        const bridgeMetadataPath = writeBridgeMetadataFixture(directory, {
            input_kind: "pdf",
            source_path: filePath,
            total_pages: 3,
            successful_pages: [2],
            failed_pages: {},
            json_result: [[{
                index: 0,
                label: "formula",
                content: "$$\n\\frac{a}{b}\n$$",
                bbox_2d: [10, 20, 300, 200],
            }]],
        });

        let observedPageNumbers: number[] | undefined;
        const result = await transcribePdfWithRouting({
            filePath,
            buffer: Buffer.from("%PDF-1.7\n", "utf-8"),
            packageRoot,
            backend: DEFAULT_BACKEND_CONFIG,
            classifyConfig: DEFAULT_CLASSIFY_CONFIG,
            pdfInspector: {
                classifyPdf: () => ({
                    pdfType: "TextBased",
                    pageCount: 3,
                    pagesNeedingOcr: [],
                    confidence: 1,
                }),
                extractPagesMarkdown: () => ({
                    pages: [
                        {
                            page: 0,
                            markdown: "The first page is clean prose with no formulas or table structure.",
                            needsOcr: false,
                        },
                        {
                            page: 1,
                            markdown: [
                                "## Math Page",
                                "Attention(Q, K, V) = softmax(QK^T / √d_k)V",
                                "PE(pos, 2i) = sin(pos / 10000^(2i / d_model))",
                                "For β and ϵ we keep the same notation throughout.",
                            ].join("\n\n"),
                            needsOcr: false,
                        },
                        {
                            page: 2,
                            markdown: "The closing page returns to plain narrative prose and references.",
                            needsOcr: false,
                        },
                    ],
                    pagesNeedingOcr: [],
                }),
            },
            runner: async ({ pageNumbers }) => {
                observedPageNumbers = pageNumbers;
                return {
                    stdout: "$$\n\\frac{a}{b}\n$$",
                    stderr: `transcribe-cli: json-result-path ${bridgeMetadataPath}\n`,
                    exitCode: 0,
                };
            },
        });

        expect(observedPageNumbers).toEqual([2]);
        expect(result.pdfRouting).toMatchObject({
            pdfType: "TextBased",
            nativePages: 2,
            ocrPages: 1,
            mathEscalatedPages: 1,
        });

        const metadata = loadBridgeMetadata(result.jsonPath as string);
        expect(metadata.successful_pages).toEqual([1, 2, 3]);
        expect(metadata.json_result[0]?.[0]?.label).toBe("text");
        expect(metadata.json_result[1]?.[0]?.label).toBe("formula");
        expect(metadata.json_result[2]?.[0]?.label).toBe("text");
    });

    it("falls back to full OCR with one warning when pdf-inspector throws", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const packageRoot = createFakePackageRoot(directory);
        const filePath = writePdfFixture(directory, "fallback.pdf");
        const bridgeMetadataPath = writeBridgeMetadataFixture(directory, {
            input_kind: "pdf",
            source_path: filePath,
            total_pages: 2,
            successful_pages: [1, 2],
            failed_pages: {},
            json_result: [
                [{ index: 0, label: "text", content: "page one" }],
                [{ index: 0, label: "text", content: "page two" }],
            ],
        });

        let observedPageNumbers: number[] | undefined;
        const result = await transcribePdfWithRouting({
            filePath,
            buffer: Buffer.from("%PDF-1.7\n", "utf-8"),
            packageRoot,
            backend: DEFAULT_BACKEND_CONFIG,
            classifyConfig: DEFAULT_CLASSIFY_CONFIG,
            pdfInspector: {
                classifyPdf: () => {
                    throw new Error("classifier exploded");
                },
                extractPagesMarkdown: () => ({
                    pages: [],
                    pagesNeedingOcr: [],
                }),
            },
            runner: async ({ pageNumbers }) => {
                observedPageNumbers = pageNumbers;
                return {
                    stdout: "page one\n\n---\n\npage two",
                    stderr: `transcribe-cli: json-result-path ${bridgeMetadataPath}\n`,
                    exitCode: 0,
                };
            },
        });

        expect(observedPageNumbers).toBeUndefined();
        expect(result.stderr).toContain("pdf-inspector fast path failed, falling back to full OCR");
        expect(result.stderr).toContain(`json-result-path ${bridgeMetadataPath}`);
        expect(result.pdfRouting).toMatchObject({
            pdfType: "Scanned",
            nativePages: 0,
            ocrPages: 2,
            mathEscalatedPages: 0,
        });
    });

    it("skips pdf-inspector entirely when classify.enabled is false", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const packageRoot = createFakePackageRoot(directory);
        const filePath = writePdfFixture(directory, "disabled.pdf");
        const bridgeMetadataPath = writeBridgeMetadataFixture(directory, {
            input_kind: "pdf",
            source_path: filePath,
            total_pages: 2,
            successful_pages: [1, 2],
            failed_pages: {},
            json_result: [
                [{ index: 0, label: "text", content: "page one" }],
                [{ index: 0, label: "text", content: "page two" }],
            ],
        });

        let classifyCalls = 0;
        const result = await transcribePdfWithRouting({
            filePath,
            buffer: Buffer.from("%PDF-1.7\n", "utf-8"),
            packageRoot,
            backend: DEFAULT_BACKEND_CONFIG,
            classifyConfig: {
                enabled: false,
                math_density_threshold: DEFAULT_CLASSIFY_CONFIG.math_density_threshold,
            },
            pdfInspector: {
                classifyPdf: () => {
                    classifyCalls += 1;
                    throw new Error("should not be called");
                },
                extractPagesMarkdown: () => {
                    throw new Error("should not be called");
                },
            },
            runner: async () => ({
                stdout: "page one\n\n---\n\npage two",
                stderr: `transcribe-cli: json-result-path ${bridgeMetadataPath}\n`,
                exitCode: 0,
            }),
        });

        expect(classifyCalls).toBe(0);
        expect(result.stderr).not.toContain("pdf-inspector fast path failed");
        expect(result.pdfRouting).toMatchObject({
            pdfType: "Scanned",
            classifyTimeMs: 0,
            nativePages: 0,
            ocrPages: 2,
            mathEscalatedPages: 0,
        });
    });
});

function createFakePackageRoot(directory: string): string {
    const packageRoot = `${directory}/fake-package-root`;
    writeMockPythonBridgeLayout(packageRoot);
    return packageRoot;
}
