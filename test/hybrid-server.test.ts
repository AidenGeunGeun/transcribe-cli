import { describe, expect, it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildHybridServerArgs, buildHybridUrl, ensureHybridServer, resolveHybridBinary } from "../lib/hybrid-server.js";
import { DEFAULT_ENGINE_CONFIG } from "../lib/config.js";
import { createTempDir, removeTempDir } from "./helpers.js";

describe("buildHybridUrl", () => {
    it("composes host and port", () => {
        expect(buildHybridUrl({ ...DEFAULT_ENGINE_CONFIG, host: "127.0.0.1", port: 5002 })).toBe("http://127.0.0.1:5002");
    });
});

describe("buildHybridServerArgs", () => {
    it("includes host, port, formula enrichment, and the cpu device by default", () => {
        expect(buildHybridServerArgs({ ...DEFAULT_ENGINE_CONFIG, host: "0.0.0.0", port: 5003 })).toEqual([
            "--host",
            "0.0.0.0",
            "--port",
            "5003",
            "--enrich-formula",
            "--device",
            "cpu",
        ]);
    });

    it("adds picture description, force-ocr, ocr-lang, and device when configured", () => {
        const args = buildHybridServerArgs({
            ...DEFAULT_ENGINE_CONFIG,
            enrichFormula: false,
            enrichPictureDescription: true,
            forceOcr: true,
            ocrLang: "ko,en",
            device: "mps",
        });
        expect(args).toContain("--enrich-picture-description");
        expect(args).toContain("--force-ocr");
        expect(args).toEqual(expect.arrayContaining(["--ocr-lang", "ko,en"]));
        expect(args).toEqual(expect.arrayContaining(["--device", "mps"]));
        expect(args).not.toContain("--enrich-formula");
    });
});

describe("ensureHybridServer", () => {
    it("raises a clear not-installed error when no backend is reachable or present", async () => {
        const dir = createTempDir();
        try {
            await expect(ensureHybridServer({
                // Port chosen to be almost certainly closed, so the health probe fails fast.
                engine: { ...DEFAULT_ENGINE_CONFIG, host: "127.0.0.1", port: 59321, startupTimeoutMs: 2_000 },
                packageRoot: dir,
                env: { TRANSCRIBE_HYBRID_BIN: join(dir, "definitely-not-here") },
            })).rejects.toThrow(/--with-hybrid|--no-hybrid/);
        } finally {
            removeTempDir(dir);
        }
    });
});

describe("resolveHybridBinary", () => {
    it("prefers an existing TRANSCRIBE_HYBRID_BIN override", () => {
        const dir = createTempDir();
        try {
            const bin = join(dir, "custom-hybrid");
            writeFileSync(bin, "#!/bin/sh\n");
            expect(resolveHybridBinary(dir, { TRANSCRIBE_HYBRID_BIN: bin })).toBe(bin);
        } finally {
            removeTempDir(dir);
        }
    });

    it("returns null when the override path is missing", () => {
        const dir = createTempDir();
        try {
            expect(resolveHybridBinary(dir, { TRANSCRIBE_HYBRID_BIN: join(dir, "nope") })).toBeNull();
        } finally {
            removeTempDir(dir);
        }
    });

    it("uses the package-local venv binary when present", () => {
        const dir = createTempDir();
        try {
            mkdirSync(join(dir, ".venv", "bin"), { recursive: true });
            const venvBin = join(dir, ".venv", "bin", "opendataloader-pdf-hybrid");
            writeFileSync(venvBin, "#!/bin/sh\n");
            expect(resolveHybridBinary(dir, {})).toBe(venvBin);
        } finally {
            removeTempDir(dir);
        }
    });

    it("falls back to the bare command name for PATH resolution", () => {
        const dir = createTempDir();
        try {
            expect(resolveHybridBinary(dir, {})).toBe("opendataloader-pdf-hybrid");
        } finally {
            removeTempDir(dir);
        }
    });
});
