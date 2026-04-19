import { afterEach, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
    DEFAULT_BACKEND_CONFIG,
    DEFAULT_CLASSIFY_CONFIG,
    DEFAULT_REMOTE_VERIFY_CONFIG,
    DEFAULT_VERIFICATION_CONFIG,
    loadTranscribeConfig,
    resolveBackendConfig,
    resolveClassifyConfig,
    resolveRemoteVerifyConfig,
    resolveVerificationConfig,
} from "../lib/config.js";
import { createTempDir, removeTempDir } from "./helpers.js";

describe("config", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("uses the current backend defaults when backend config is missing", () => {
        expect(resolveBackendConfig({})).toEqual(DEFAULT_BACKEND_CONFIG);
        expect(resolveClassifyConfig({})).toEqual(DEFAULT_CLASSIFY_CONFIG);
        expect(resolveRemoteVerifyConfig({})).toEqual(DEFAULT_REMOTE_VERIFY_CONFIG);
        expect(resolveVerificationConfig({})).toEqual(DEFAULT_VERIFICATION_CONFIG);
    });

    it("parses a valid backend section", () => {
        const directory = createTempDir();
        tempDirs.push(directory);

        writeFileSync(join(directory, "config.jsonc"), JSON.stringify({
            backend: {
                provider: "omlx",
                api_host: "127.0.0.1",
                api_port: 8100,
                api_path: "/v1/chat/completions",
                model: "custom-model",
            },
        }, null, 2));

        const loaded = loadTranscribeConfig(directory);
        expect(resolveBackendConfig(loaded.config)).toEqual({
            provider: "omlx",
            api_host: "127.0.0.1",
            api_port: 8100,
            api_path: "/v1/chat/completions",
            model: "custom-model",
        });
    });

    it("rejects invalid backend shapes clearly", () => {
        const directory = createTempDir();
        tempDirs.push(directory);

        writeFileSync(join(directory, "config.jsonc"), JSON.stringify({
            backend: {
                api_port: "eight-thousand",
            },
        }, null, 2));

        const loaded = loadTranscribeConfig(directory);
        expect(() => resolveBackendConfig(loaded.config)).toThrowError(/backend\.api_port/);
    });

    it("parses remote and verification config overrides", () => {
        const directory = createTempDir();
        tempDirs.push(directory);

        writeFileSync(join(directory, "config.jsonc"), JSON.stringify({
            remote: {
                provider: "openrouter",
                model: "google/gemini-3.1-flash-lite-preview",
                max_regions: 12,
                timeout_ms: 15_000,
            },
            verification: {
                formula_render: true,
                table_structure: true,
                text_heuristics: false,
                long_text_min_chars: 80,
            },
        }, null, 2));

        const loaded = loadTranscribeConfig(directory);
        expect(resolveRemoteVerifyConfig(loaded.config)).toEqual({
            provider: "openrouter",
            model: "google/gemini-3.1-flash-lite-preview",
            max_regions: 12,
            timeout_ms: 15_000,
        });
        expect(resolveVerificationConfig(loaded.config)).toEqual({
            formula_render: true,
            table_structure: true,
            text_heuristics: false,
            long_text_min_chars: 80,
        });
    });

    it("parses classify config overrides", () => {
        const directory = createTempDir();
        tempDirs.push(directory);

        writeFileSync(join(directory, "config.jsonc"), JSON.stringify({
            classify: {
                enabled: false,
                math_density_threshold: 0.72,
            },
        }, null, 2));

        const loaded = loadTranscribeConfig(directory);
        expect(resolveClassifyConfig(loaded.config)).toEqual({
            enabled: false,
            math_density_threshold: 0.72,
        });
    });
});
