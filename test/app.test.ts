import { describe, expect, it, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../lib/app.js";
import type { ConvertOutcome, HybridServerStatus, PdfConvertOptions, RunCliOptions } from "../lib/types.js";
import { createStdin, createTempDir, getPackageRoot, removeTempDir, writeCsvFixture, writeDocxFixture, writePdfFixture } from "./helpers.js";

function fakes(outcome: Partial<ConvertOutcome> = {}, status: Partial<HybridServerStatus> = {}) {
    const captured: { pdf?: PdfConvertOptions } = {};
    const convertPdf = vi.fn(async (options: PdfConvertOptions): Promise<ConvertOutcome> => {
        captured.pdf = options;
        return { output: "# Heading\n\nBody text.\n", figureCount: 0, ...outcome };
    });
    const ensureHybridServer = vi.fn(async (): Promise<HybridServerStatus> => ({
        url: "http://127.0.0.1:5002",
        state: "started",
        ...status,
    }));
    return { convertPdf, ensureHybridServer, captured };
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

describe("runCli: help and version", () => {
    it("prints help", async () => {
        const result = await run({ argv: ["--help"] });
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toMatch(/transcribe-cli/);
        expect(result.stdout).toMatch(/--no-hybrid/);
    });

    it("prints the package version", async () => {
        const result = await run({ argv: ["--version"], packageRoot: getPackageRoot() });
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    });
});

describe("runCli: CSV", () => {
    it("converts a CSV file to a markdown table deterministically", async () => {
        const dir = createTempDir();
        try {
            const path = writeCsvFixture(dir, "Name,Score\nAlpha,10\n");
            const { convertPdf, ensureHybridServer } = fakes();
            const result = await run({ argv: [path], convertPdf, ensureHybridServer });
            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain("| Name | Score |");
            expect(result.stderr).toMatch(/format=csv \| mode=deterministic/);
            expect(convertPdf).not.toHaveBeenCalled();
            expect(ensureHybridServer).not.toHaveBeenCalled();
        } finally {
            removeTempDir(dir);
        }
    });
});

describe("runCli: PDF dispatch", () => {
    it("uses hybrid mode by default and starts the backend", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, ensureHybridServer, captured } = fakes({ figureCount: 3 });
            const result = await run({ argv: [path], convertPdf, ensureHybridServer });
            expect(result.exitCode).toBe(0);
            expect(ensureHybridServer).toHaveBeenCalledTimes(1);
            expect(captured.pdf?.useHybrid).toBe(true);
            expect(captured.pdf?.hybridUrl).toBe("http://127.0.0.1:5002");
            expect(result.stderr).toMatch(/format=pdf \| mode=hybrid \| backend=started \| figures=3/);
        } finally {
            removeTempDir(dir);
        }
    });

    it("--no-hybrid skips the backend and runs native", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, ensureHybridServer, captured } = fakes();
            const result = await run({ argv: [path, "--no-hybrid"], convertPdf, ensureHybridServer });
            expect(result.exitCode).toBe(0);
            expect(ensureHybridServer).not.toHaveBeenCalled();
            expect(captured.pdf?.useHybrid).toBe(false);
            expect(captured.pdf?.hybridUrl).toBeUndefined();
            expect(result.stderr).toMatch(/mode=native/);
        } finally {
            removeTempDir(dir);
        }
    });

    it("--json asks for structured output", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, ensureHybridServer, captured } = fakes();
            await run({ argv: [path, "--json"], convertPdf, ensureHybridServer });
            expect(captured.pdf?.asJson).toBe(true);
        } finally {
            removeTempDir(dir);
        }
    });

    it("accepts JSON input on stdin with a hybrid override", async () => {
        const dir = createTempDir();
        try {
            const path = writePdfFixture(dir);
            const { convertPdf, ensureHybridServer, captured } = fakes();
            const result = await run({
                argv: [],
                stdin: createStdin(JSON.stringify({ input: path, hybrid: false })),
                convertPdf,
                ensureHybridServer,
            });
            expect(result.exitCode).toBe(0);
            expect(captured.pdf?.useHybrid).toBe(false);
            expect(ensureHybridServer).not.toHaveBeenCalled();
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
            const { convertPdf, ensureHybridServer, captured } = fakes();
            await run({ argv: [path], packageRoot, convertPdf, ensureHybridServer });
            expect(ensureHybridServer).not.toHaveBeenCalled();
            expect(captured.pdf?.useHybrid).toBe(false);
        } finally {
            removeTempDir(dir);
            removeTempDir(packageRoot);
        }
    });
});

describe("runCli: errors", () => {
    it("rejects an unsupported format with a conversion hint", async () => {
        const dir = createTempDir();
        try {
            const path = writeDocxFixture(dir);
            const result = await run({ argv: [path] });
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toMatch(/export it to PDF/);
            expect(result.stdout).toBe("");
        } finally {
            removeTempDir(dir);
        }
    });

    it("reports a missing file", async () => {
        const result = await run({ argv: ["/tmp/does-not-exist-9281.pdf"] });
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toMatch(/file not found/);
    });

    it("rejects URL input", async () => {
        const result = await run({ argv: ["https://example.com/a.pdf"] });
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toMatch(/URL input is not supported/);
    });

    it("rejects an unknown flag", async () => {
        const result = await run({ argv: ["--frobnicate", "/tmp/x.pdf"] });
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toMatch(/unknown flag/);
    });

    it("rejects empty input", async () => {
        const result = await run({ argv: [], stdin: createStdin("", true) });
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toMatch(/expected a file path/);
    });
});
