import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_ENGINE_CONFIG, DEFAULT_IMAGES_CONFIG, loadTranscribeConfig, resolveEngineConfig, resolveImagesConfig } from "../lib/config.js";
import { createTempDir, removeTempDir } from "./helpers.js";

function withConfig(contents: string, run: (root: string) => void): void {
    const dir = createTempDir();
    try {
        writeFileSync(join(dir, "config.jsonc"), contents);
        run(dir);
    } finally {
        removeTempDir(dir);
    }
}

describe("loadTranscribeConfig", () => {
    it("returns defaults when no config file exists", () => {
        const dir = createTempDir();
        try {
            const loaded = loadTranscribeConfig(dir, {});
            expect(loaded.exists).toBe(false);
            expect(loaded.config.engine).toEqual(DEFAULT_ENGINE_CONFIG);
            expect(loaded.config.images).toEqual(DEFAULT_IMAGES_CONFIG);
        } finally {
            removeTempDir(dir);
        }
    });

    it("parses JSONC with comments and trailing commas", () => {
        withConfig(`{
            // engine override
            "engine": { "hybridMode": "auto", "port": 6000, },
            "images": { "output": "embedded" },
        }`, (root) => {
            const loaded = loadTranscribeConfig(root, {});
            expect(loaded.exists).toBe(true);
            expect(loaded.config.engine.hybridMode).toBe("auto");
            expect(loaded.config.engine.port).toBe(6000);
            expect(loaded.config.images.output).toBe("embedded");
        });
    });

    it("rejects an invalid hybrid value", () => {
        withConfig(`{ "engine": { "hybrid": "gpu-magic" } }`, (root) => {
            expect(() => loadTranscribeConfig(root, {})).toThrow(/engine.hybrid must be one of/);
        });
    });

    it("rejects an out-of-range port", () => {
        withConfig(`{ "engine": { "port": 0 } }`, (root) => {
            expect(() => loadTranscribeConfig(root, {})).toThrow(/engine.port/);
        });
    });
});

describe("resolveEngineConfig / resolveImagesConfig", () => {
    it("fills missing fields from defaults", () => {
        const engine = resolveEngineConfig({ hybridMode: "full" });
        expect(engine.hybridMode).toBe("full");
        expect(engine.host).toBe(DEFAULT_ENGINE_CONFIG.host);
        expect(engine.port).toBe(DEFAULT_ENGINE_CONFIG.port);
    });

    it("rejects a bad image output mode", () => {
        expect(() => resolveImagesConfig({ output: "sideways" })).toThrow(/images.output must be one of/);
    });

    it("rejects a non-boolean hybridFallback", () => {
        expect(() => resolveEngineConfig({ hybridFallback: "yes" })).toThrow(/engine.hybridFallback must be a boolean/);
    });
});
