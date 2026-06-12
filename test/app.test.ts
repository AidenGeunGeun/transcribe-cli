import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../lib/app.js";
import type {
    FailureReceipt,
    HybridServerStatus,
    KordocConvertOptions,
    KordocOutcome,
    PdfConvertOptions,
    PdfConvertOutcome,
    RunCliOptions,
    SuccessReceipt,
} from "../lib/types.js";
import {
    createStdin,
    createTempDir,
    getPackageRoot,
    removeTempDir,
    writeCsvFixture,
    writeOleDocumentFixture,
    writePdfFixture,
    writeZipDocumentFixture,
} from "./helpers.js";

function fakes(
    pdfOutcome: Partial<PdfConvertOutcome> = {},
    kordocOutcome: Partial<KordocOutcome> = {},
    status: Partial<HybridServerStatus> = {},
) {
    const captured: { pdf?: PdfConvertOptions; kordoc?: KordocConvertOptions } = {};
    const convertPdf = vi.fn(async (options: PdfConvertOptions): Promise<PdfConvertOutcome> => {
        captured.pdf = options;
        const markdownPath = join(options.outputDir, `${options.stem}.md`);
        const jsonPath = join(options.outputDir, `${options.stem}.json`);
        writeFileSync(markdownPath, "# Heading\n\nBody text.\n");
        writeFileSync(jsonPath, '{"kids":[{"page number":2}]}');
        return { markdownPath, jsonPath, figureCount: 0, metadata: { pageCount: 2 }, ...pdfOutcome };
    });
    const convertKordoc = vi.fn(async (options: KordocConvertOptions): Promise<KordocOutcome> => {
        captured.kordoc = options;
        return {
            markdown: "# 제목\n\n본문입니다.\n",
            structured: { engine: "kordoc", fileType: options.format, blocks: [] },
            metadata: { title: "제목" },
            warnings: [],
            degraded: false,
            images: [],
            ...kordocOutcome,
        };
    });
    const ensureHybridServer = vi.fn(async (): Promise<HybridServerStatus> => ({
        url: "http://127.0.0.1:5002",
        state: "started",
        ...status,
    }));
    return { convertPdf, convertKordoc, ensureHybridServer, captured };
}

function run(extra: Partial<RunCliOptions>): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return runCli({
        argv: [],
        env: {},
        cwd: createTempDir(),
        packageRoot: createTempDir(),
        ...extra,
    });
}

function parseSuccessReceipt(stdout: string): SuccessReceipt {
    const receipt = JSON.parse(stdout) as SuccessReceipt;
    expect(receipt.success).toBe(true);
    return receipt;
}

function parseFailureReceipt(stdout: string): FailureReceipt {
    const receipt = JSON.parse(stdout) as FailureReceipt;
    expect(receipt.success).toBe(false);
    return receipt;
}

const RECEIPT_KEYS = ["success", "format", "engine", "status", "input", "outputDir", "artifacts", "metadata", "warnings", "elapsedMs"];

describe("runCli: help and version", () => {
    it("prints help describing the receipt model and full format set", async () => {
        const result = await run({ argv: ["--help"] });
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toMatch(/receipt/i);
        expect(result.stdout).toMatch(/HWPX/);
        expect(result.stdout).toMatch(/kordoc/);
        expect(result.stdout).not.toMatch(/--json/);
        expect(result.stdout).not.toMatch(/export to PDF first/i);
    });

    it("prints the package version", async () => {
        const result = await run({ argv: ["--version"], packageRoot: getPackageRoot() });
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    });
});

describe("runCli: CSV receipt", () => {
    it("writes both artifacts and prints a receipt instead of content", async () => {
        const dir = createTempDir();
        try {
            const path = writeCsvFixture(dir, "Name,Score\nAlpha,10\n");
            const { convertPdf, convertKordoc, ensureHybridServer } = fakes();
            const result = await run({ argv: [path], convertPdf, convertKordoc, ensureHybridServer });
            expect(result.exitCode).toBe(0);

            const receipt = parseSuccessReceipt(result.stdout);
            expect(receipt.format).toBe("csv");
            expect(receipt.engine).toBe("builtin-csv");
            expect(receipt.status).toBe("ok");
            expect(receipt.metadata).toMatchObject({ rows: 2, columns: 2 });

            // The receipt carries paths, never the content itself.
            expect(result.stdout).not.toContain("| Name | Score |");
            expect(readFileSync(receipt.artifacts.markdown, "utf-8")).toContain("| Name | Score |");
            const structured = JSON.parse(readFileSync(receipt.artifacts.json, "utf-8"));
            expect(structured.records).toEqual([["Name", "Score"], ["Alpha", "10"]]);

            expect(result.stderr).toMatch(/format=csv \| engine=builtin-csv \| mode=deterministic/);
            expect(convertPdf).not.toHaveBeenCalled();
            expect(convertKordoc).not.toHaveBeenCalled();
            expect(ensureHybridServer).not.toHaveBeenCalled();
        } finally {
            removeTempDir(dir);
        }
    });
});

describe("runCli: kordoc routing", () => {
    const cases: Array<{ fileName: string; format: string; kind: "zip" | "ole" }> = [
        { fileName: "report.docx", format: "docx", kind: "zip" },
        { fileName: "sheet.xlsx", format: "xlsx", kind: "zip" },
        { fileName: "doc.hwpx", format: "hwpx", kind: "zip" },
        { fileName: "doc.hwp", format: "hwp", kind: "ole" },
        { fileName: "sheet.xls", format: "xls", kind: "ole" },
    ];

    for (const testCase of cases) {
        it(`routes ${testCase.fileName} to kordoc, never opendataloader`, async () => {
            const dir = createTempDir();
            try {
                const path =
                    testCase.kind === "zip"
                        ? writeZipDocumentFixture(dir, testCase.fileName)
                        : writeOleDocumentFixture(dir, testCase.fileName);
                const { convertPdf, convertKordoc, ensureHybridServer, captured } = fakes();
                const result = await run({ argv: [path], convertPdf, convertKordoc, ensureHybridServer });
                expect(result.exitCode).toBe(0);
                expect(convertKordoc).toHaveBeenCalledTimes(1);
                expect(convertPdf).not.toHaveBeenCalled();
                expect(ensureHybridServer).not.toHaveBeenCalled();
                expect(captured.kordoc?.format).toBe(testCase.format);

                const receipt = parseSuccessReceipt(result.stdout);
                expect(receipt.format).toBe(testCase.format);
                expect(receipt.engine).toBe("kordoc");
                expect(result.stderr).toMatch(new RegExp(`format=${testCase.format} \\| engine=kordoc`));
            } finally {
                removeTempDir(dir);
            }
        });
    }

    it("writes both artifacts to the receipt-referenced output dir", async () => {
        const dir = createTempDir();
        try {
            const path = writeZipDocumentFixture(dir, "report.docx");
            const { convertPdf, convertKordoc, ensureHybridServer } = fakes();
            const result = await run({ argv: [path], convertPdf, convertKordoc, ensureHybridServer });
            const receipt = parseSuccessReceipt(result.stdout);

            expect(receipt.artifacts.markdown).toBe(join(receipt.outputDir, "report.md"));
            expect(receipt.artifacts.json).toBe(join(receipt.outputDir, "report.json"));
            expect(readFileSync(receipt.artifacts.markdown, "utf-8")).toContain("본문입니다");
            const structured = JSON.parse(readFileSync(receipt.artifacts.json, "utf-8"));
            expect(structured.engine).toBe("kordoc");
            expect(receipt.metadata).toMatchObject({ title: "제목" });

            // Content stays out of the agent's context.
            expect(result.stdout).not.toContain("본문입니다");
        } finally {
            removeTempDir(dir);
        }
    });

    it("surfaces a degraded parse as a branchable receipt status with warnings", async () => {
        const dir = createTempDir();
        try {
            const path = writeOleDocumentFixture(dir, "doc.hwp");
            const { convertPdf, convertKordoc, ensureHybridServer } = fakes(
                {},
                { degraded: true, warnings: [{ code: "PARTIAL_PARSE", message: "section 2 unreadable" }] },
            );
            const result = await run({ argv: [path], convertPdf, convertKordoc, ensureHybridServer });
            const receipt = parseSuccessReceipt(result.stdout);
            expect(receipt.status).toBe("degraded");
            expect(receipt.warnings).toEqual([{ code: "PARTIAL_PARSE", message: "section 2 unreadable" }]);
        } finally {
            removeTempDir(dir);
        }
    });

    it("writes extracted images to a sidecar dir and rewrites markdown links", async () => {
        const dir = createTempDir();
        try {
            const path = writeZipDocumentFixture(dir, "report.docx");
            const { convertPdf, convertKordoc, ensureHybridServer } = fakes(
                {},
                {
                    markdown: "![figure](image_001.png)\n",
                    images: [{ filename: "image_001.png", data: new Uint8Array([1, 2, 3]) }],
                },
            );
            const result = await run({ argv: [path], convertPdf, convertKordoc, ensureHybridServer });
            const receipt = parseSuccessReceipt(result.stdout);
            expect(receipt.artifacts.images).toBe(join(receipt.outputDir, "report.imgs"));
            expect(existsSync(join(receipt.outputDir, "report.imgs", "image_001.png"))).toBe(true);
            expect(readFileSync(receipt.artifacts.markdown, "utf-8")).toContain("](report.imgs/image_001.png)");
        } finally {
            removeTempDir(dir);
        }
    });
});

describe("runCli: PDF dispatch", () => {
    it("uses hybrid mode by default, starts the backend, and prints a receipt", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, convertKordoc, ensureHybridServer, captured } = fakes({ figureCount: 3 });
            const result = await run({ argv: [path], convertPdf, convertKordoc, ensureHybridServer });
            expect(result.exitCode).toBe(0);
            expect(ensureHybridServer).toHaveBeenCalledTimes(1);
            expect(captured.pdf?.useHybrid).toBe(true);
            expect(captured.pdf?.hybridUrl).toBe("http://127.0.0.1:5002");
            expect(convertKordoc).not.toHaveBeenCalled();

            const receipt = parseSuccessReceipt(result.stdout);
            expect(receipt.format).toBe("pdf");
            expect(receipt.engine).toBe("opendataloader");
            expect(receipt.metadata).toMatchObject({ pageCount: 2 });
            expect(receipt.artifacts.images).toBe(join(receipt.outputDir, "sample.imgs"));
            expect(result.stderr).toMatch(/format=pdf \| engine=opendataloader \| mode=hybrid \| backend=started \| figures=3/);
        } finally {
            removeTempDir(dir);
        }
    });

    it("--no-hybrid skips the backend and runs native", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, convertKordoc, ensureHybridServer, captured } = fakes();
            const result = await run({ argv: [path, "--no-hybrid"], convertPdf, convertKordoc, ensureHybridServer });
            expect(result.exitCode).toBe(0);
            expect(ensureHybridServer).not.toHaveBeenCalled();
            expect(captured.pdf?.useHybrid).toBe(false);
            expect(captured.pdf?.hybridUrl).toBeUndefined();
            expect(result.stderr).toMatch(/mode=native/);
        } finally {
            removeTempDir(dir);
        }
    });

    it("accepts JSON input on stdin and ignores legacy processing fields", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, convertKordoc, ensureHybridServer, captured } = fakes();
            const result = await run({
                argv: [],
                // `input` is the only meaningful processing field; legacy toggles are ignored.
                stdin: createStdin(JSON.stringify({ input: path, hybrid: false, json: true })),
                convertPdf,
                convertKordoc,
                ensureHybridServer,
            });
            expect(result.exitCode).toBe(0);
            expect(captured.pdf?.useHybrid).toBe(true);
            expect(ensureHybridServer).toHaveBeenCalledTimes(1);
        } finally {
            removeTempDir(dir);
        }
    });

    it("honors engine.hybrid=off from config without a flag", async () => {
        const dir = createTempDir();
        const packageRoot = createTempDir();
        try {
            writeFileSync(join(packageRoot, "config.jsonc"), `{ "engine": { "hybrid": "off" } }`);
            const path = writePdfFixture(dir);
            const { convertPdf, convertKordoc, ensureHybridServer, captured } = fakes();
            await run({ argv: [path], packageRoot, convertPdf, convertKordoc, ensureHybridServer });
            expect(ensureHybridServer).not.toHaveBeenCalled();
            expect(captured.pdf?.useHybrid).toBe(false);
        } finally {
            removeTempDir(dir);
            removeTempDir(packageRoot);
        }
    });
});

describe("runCli: uniform receipt shape", () => {
    it("produces the same top-level keys for every engine", async () => {
        const dir = createTempDir();
        try {
            const { convertPdf, convertKordoc, ensureHybridServer } = fakes();
            const seams = { convertPdf, convertKordoc, ensureHybridServer };

            const csv = await run({ argv: [writeCsvFixture(dir, "a,b\n1,2\n")], ...seams });
            const docx = await run({ argv: [writeZipDocumentFixture(dir, "x.docx")], ...seams });
            const pdf = await run({ argv: [writePdfFixture(dir)], ...seams });

            for (const result of [csv, docx, pdf]) {
                const receipt = parseSuccessReceipt(result.stdout);
                expect(Object.keys(receipt).sort()).toEqual([...RECEIPT_KEYS].sort());
            }
        } finally {
            removeTempDir(dir);
        }
    });
});

describe("runCli: failure receipts", () => {
    it("rejects an unsupported format with a structured receipt naming what is supported", async () => {
        const dir = createTempDir();
        try {
            const path = writeZipDocumentFixture(dir, "deck.pptx");
            const result = await run({ argv: [path] });
            expect(result.exitCode).toBe(1);
            const receipt = parseFailureReceipt(result.stdout);
            expect(receipt.error.code).toBe("UNSUPPORTED_FORMAT");
            expect(receipt.error.message).toMatch(/export it to PDF/);
            expect(receipt.error.message).toMatch(/'\.pptx'/);
            expect(receipt.error.message).toMatch(/PDF, HWP, HWPX, HWPML, DOCX, XLS, XLSX, and CSV\/TSV/);
            expect(result.stderr).toMatch(/unsupported format/);
        } finally {
            removeTempDir(dir);
        }
    });

    it("reports a missing file with a distinct code", async () => {
        const result = await run({ argv: ["/tmp/does-not-exist-9281.pdf"] });
        expect(result.exitCode).toBe(1);
        const receipt = parseFailureReceipt(result.stdout);
        expect(receipt.error.code).toBe("FILE_NOT_FOUND");
        expect(receipt.error.message).toMatch(/file not found/);
    });

    it("surfaces an engine parse failure with a distinct code", async () => {
        const dir = createTempDir();
        try {
            const path = writeZipDocumentFixture(dir, "broken.hwpx");
            const convertKordoc = vi.fn(async (): Promise<KordocOutcome> => {
                const { TranscribeError } = await import("../lib/errors.js");
                throw new TranscribeError("PARSE_FAILED", "transcribe-cli: kordoc could not parse broken.hwpx: corrupt zip");
            });
            const result = await run({ argv: [path], convertKordoc });
            expect(result.exitCode).toBe(1);
            const receipt = parseFailureReceipt(result.stdout);
            expect(receipt.error.code).toBe("PARSE_FAILED");
        } finally {
            removeTempDir(dir);
        }
    });

    it("rejects URL input", async () => {
        const result = await run({ argv: ["https://example.com/a.pdf"] });
        expect(result.exitCode).toBe(1);
        const receipt = parseFailureReceipt(result.stdout);
        expect(receipt.error.code).toBe("URL_INPUT");
    });

    it("rejects an unknown flag (including the removed --json)", async () => {
        for (const flag of ["--frobnicate", "--json"]) {
            const result = await run({ argv: [flag, "/tmp/x.pdf"] });
            expect(result.exitCode).toBe(1);
            const receipt = parseFailureReceipt(result.stdout);
            expect(receipt.error.code).toBe("INVALID_INPUT");
        }
    });

    it("rejects empty input", async () => {
        const result = await run({ argv: [], stdin: createStdin("", true) });
        expect(result.exitCode).toBe(1);
        const receipt = parseFailureReceipt(result.stdout);
        expect(receipt.error.code).toBe("INVALID_INPUT");
    });
});
