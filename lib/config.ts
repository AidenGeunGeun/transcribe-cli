import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { TranscribeError } from "./errors.js";
import type { BackendConfig, ClassifyConfig, RemoteVerifyConfig, VerificationConfig } from "./types.js";

export interface LoadedTranscribeConfig {
    configPath: string;
    config: Record<string, unknown>;
    exists: boolean;
}

export const DEFAULT_BACKEND_CONFIG: BackendConfig = {
    provider: "omlx",
    api_host: "localhost",
    api_port: 8000,
    api_path: "/v1/chat/completions",
    model: "GLM-OCR-bf16",
};

export const DEFAULT_REMOTE_VERIFY_CONFIG: RemoteVerifyConfig = {
    provider: "openrouter",
    model: "google/gemini-3.1-flash-lite-preview",
    max_regions: 50,
    timeout_ms: 30_000,
};

export const DEFAULT_VERIFICATION_CONFIG: VerificationConfig = {
    formula_render: true,
    table_structure: true,
    text_heuristics: true,
    long_text_min_chars: 50,
};

export const DEFAULT_CLASSIFY_CONFIG: ClassifyConfig = {
    enabled: true,
    math_density_threshold: 0.55,
};

export function loadTranscribeConfig(packageRoot: string, env: NodeJS.ProcessEnv = process.env): LoadedTranscribeConfig {
    const overridePath = env.TRANSCRIBE_CONFIG_PATH?.trim();
    const configPath = overridePath
        ? (isAbsolute(overridePath) ? overridePath : resolve(overridePath))
        : join(packageRoot, "config.jsonc");

    if (!existsSync(configPath)) {
        return {
            configPath,
            config: {},
            exists: false,
        };
    }

    try {
        const parsed = JSON.parse(stripJsonComments(readFileSync(configPath, "utf-8"))) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config.jsonc must contain a JSON object.");
        }

        return {
            configPath,
            config: parsed as Record<string, unknown>,
            exists: true,
        };
    } catch (error) {
        if (error instanceof TranscribeError) {
            throw error;
        }
        throw new TranscribeError(
            "INVALID_CONFIG",
            `transcribe-cli: config.jsonc could not be parsed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
    }
}

export function resolveBackendConfig(config: Record<string, unknown>): BackendConfig {
    const rawBackend = config.backend;

    if (rawBackend === undefined) {
        return { ...DEFAULT_BACKEND_CONFIG };
    }

    if (!isRecord(rawBackend)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config backend must be a JSON object.");
    }

    const provider = readOptionalString(rawBackend.provider, "backend.provider");
    if (provider !== undefined && provider !== "omlx") {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config backend.provider must be 'omlx'.");
    }

    const apiHost = readOptionalString(rawBackend.api_host, "backend.api_host") ?? DEFAULT_BACKEND_CONFIG.api_host;
    const apiPort = readOptionalInteger(rawBackend.api_port, "backend.api_port") ?? DEFAULT_BACKEND_CONFIG.api_port;
    const apiPath = readOptionalPath(rawBackend.api_path, "backend.api_path") ?? DEFAULT_BACKEND_CONFIG.api_path;
    const model = readOptionalString(rawBackend.model, "backend.model") ?? DEFAULT_BACKEND_CONFIG.model;

    return {
        provider: "omlx",
        api_host: apiHost,
        api_port: apiPort,
        api_path: apiPath,
        model,
    };
}

export function resolveRemoteVerifyConfig(config: Record<string, unknown>): RemoteVerifyConfig {
    const rawRemote = config.remote;

    if (rawRemote === undefined) {
        return { ...DEFAULT_REMOTE_VERIFY_CONFIG };
    }

    if (!isRecord(rawRemote)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config remote must be a JSON object.");
    }

    const provider = readOptionalString(rawRemote.provider, "remote.provider");
    if (provider !== undefined && provider !== "openrouter") {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config remote.provider must be 'openrouter'.");
    }

    return {
        provider: "openrouter",
        model: readOptionalString(rawRemote.model, "remote.model") ?? DEFAULT_REMOTE_VERIFY_CONFIG.model,
        max_regions: readOptionalInteger(rawRemote.max_regions, "remote.max_regions") ?? DEFAULT_REMOTE_VERIFY_CONFIG.max_regions,
        timeout_ms: readOptionalInteger(rawRemote.timeout_ms, "remote.timeout_ms") ?? DEFAULT_REMOTE_VERIFY_CONFIG.timeout_ms,
    };
}

export function resolveVerificationConfig(config: Record<string, unknown>): VerificationConfig {
    const rawVerification = config.verification;

    if (rawVerification === undefined) {
        return { ...DEFAULT_VERIFICATION_CONFIG };
    }

    if (!isRecord(rawVerification)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config verification must be a JSON object.");
    }

    return {
        formula_render: readOptionalBoolean(rawVerification.formula_render, "verification.formula_render") ?? DEFAULT_VERIFICATION_CONFIG.formula_render,
        table_structure: readOptionalBoolean(rawVerification.table_structure, "verification.table_structure") ?? DEFAULT_VERIFICATION_CONFIG.table_structure,
        text_heuristics: readOptionalBoolean(rawVerification.text_heuristics, "verification.text_heuristics") ?? DEFAULT_VERIFICATION_CONFIG.text_heuristics,
        long_text_min_chars: readOptionalInteger(rawVerification.long_text_min_chars, "verification.long_text_min_chars") ?? DEFAULT_VERIFICATION_CONFIG.long_text_min_chars,
    };
}

export function resolveClassifyConfig(config: Record<string, unknown>): ClassifyConfig {
    const rawClassify = config.classify;

    if (rawClassify === undefined) {
        return { ...DEFAULT_CLASSIFY_CONFIG };
    }

    if (!isRecord(rawClassify)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config classify must be a JSON object.");
    }

    return {
        enabled: readOptionalBoolean(rawClassify.enabled, "classify.enabled") ?? DEFAULT_CLASSIFY_CONFIG.enabled,
        math_density_threshold: readOptionalNumberInRange(rawClassify.math_density_threshold, "classify.math_density_threshold", 0, 1)
            ?? DEFAULT_CLASSIFY_CONFIG.math_density_threshold,
    };
}

function stripJsonComments(source: string): string {
    let result = "";
    let inString = false;
    let stringQuote = "";

    for (let index = 0; index < source.length; index += 1) {
        const current = source[index] ?? "";
        const next = source[index + 1] ?? "";

        if (inString) {
            result += current;
            if (current === stringQuote && source[index - 1] !== "\\") {
                inString = false;
                stringQuote = "";
            }
            continue;
        }

        if ((current === '"' || current === "'") && source[index - 1] !== "\\") {
            inString = true;
            stringQuote = current;
            result += current;
            continue;
        }

        if (current === "/" && next === "/") {
            while (index < source.length && source[index] !== "\n") {
                index += 1;
            }
            result += "\n";
            continue;
        }

        if (current === "/" && next === "*") {
            index += 2;
            while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
                index += 1;
            }
            index += 1;
            continue;
        }

        result += current;
    }

    return result.replace(/,\s*([}\]])/g, "$1");
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readOptionalString(value: unknown, key: string): string | undefined {
    if (value === undefined) {
        return undefined;
    }

    if (typeof value !== "string" || value.trim().length === 0) {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must be a non-empty string.`);
    }

    return value.trim();
}

function readOptionalInteger(value: unknown, key: string): number | undefined {
    if (value === undefined) {
        return undefined;
    }

    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must be a positive integer.`);
    }

    return value;
}

function readOptionalBoolean(value: unknown, key: string): boolean | undefined {
    if (value === undefined) {
        return undefined;
    }

    if (typeof value !== "boolean") {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must be a boolean.`);
    }

    return value;
}

function readOptionalPath(value: unknown, key: string): string | undefined {
    const parsed = readOptionalString(value, key);
    if (parsed === undefined) {
        return undefined;
    }

    if (!parsed.startsWith("/")) {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must start with '/'.`);
    }

    return parsed;
}

function readOptionalNumberInRange(value: unknown, key: string, minExclusive: number, maxInclusive: number): number | undefined {
    if (value === undefined) {
        return undefined;
    }

    if (typeof value !== "number" || !Number.isFinite(value) || value <= minExclusive || value > maxInclusive) {
        throw new TranscribeError(
            "INVALID_CONFIG",
            `transcribe-cli: config ${key} must be a number greater than ${minExclusive} and at most ${maxInclusive}.`,
        );
    }

    return value;
}
