import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { TranscribeError } from "./errors.js";
import type { EngineConfig, ImagesConfig, LoadedTranscribeConfig, TranscribeConfig } from "./types.js";

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
    hybrid: "docling-fast",
    hybridMode: "full",
    host: "127.0.0.1",
    port: 5002,
    startupTimeoutMs: 180_000,
    requestTimeoutMs: 0,
    hybridFallback: false,
    enrichFormula: true,
    enrichPictureDescription: false,
    forceOcr: false,
    ocrLang: undefined,
    device: "cpu",
};

export const DEFAULT_IMAGES_CONFIG: ImagesConfig = {
    output: "external",
    format: "png",
};

export const DEFAULT_CONFIG: TranscribeConfig = {
    engine: { ...DEFAULT_ENGINE_CONFIG },
    images: { ...DEFAULT_IMAGES_CONFIG },
};

const HYBRID_VALUES = new Set(["off", "docling-fast", "hancom-ai"]);
const HYBRID_MODE_VALUES = new Set(["auto", "full"]);
const DEVICE_VALUES = new Set(["auto", "cpu", "cuda", "mps", "xpu"]);
const IMAGE_OUTPUT_VALUES = new Set(["external", "embedded", "off"]);
const IMAGE_FORMAT_VALUES = new Set(["png", "jpeg"]);

export function loadTranscribeConfig(packageRoot: string, env: NodeJS.ProcessEnv = process.env): LoadedTranscribeConfig {
    const overridePath = env.TRANSCRIBE_CONFIG_PATH?.trim();
    const configPath = overridePath
        ? (isAbsolute(overridePath) ? overridePath : resolve(overridePath))
        : join(packageRoot, "config.jsonc");

    if (!existsSync(configPath)) {
        return { configPath, config: cloneDefaults(), exists: false };
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(stripJsonComments(readFileSync(configPath, "utf-8")));
    } catch (error) {
        throw new TranscribeError(
            "INVALID_CONFIG",
            `transcribe-cli: config.jsonc could not be parsed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
    }

    if (!isRecord(parsed)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config.jsonc must contain a JSON object.");
    }

    return {
        configPath,
        config: {
            engine: resolveEngineConfig(parsed.engine),
            images: resolveImagesConfig(parsed.images),
        },
        exists: true,
    };
}

export function resolveEngineConfig(raw: unknown): EngineConfig {
    if (raw === undefined) {
        return { ...DEFAULT_ENGINE_CONFIG };
    }
    if (!isRecord(raw)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config engine must be a JSON object.");
    }

    const hybrid = readOptionalEnum(raw.hybrid, "engine.hybrid", HYBRID_VALUES) ?? DEFAULT_ENGINE_CONFIG.hybrid;
    const hybridMode = readOptionalEnum(raw.hybridMode, "engine.hybridMode", HYBRID_MODE_VALUES) ?? DEFAULT_ENGINE_CONFIG.hybridMode;
    const host = readOptionalString(raw.host, "engine.host") ?? DEFAULT_ENGINE_CONFIG.host;
    const port = readOptionalInteger(raw.port, "engine.port", { min: 1, max: 65_535 }) ?? DEFAULT_ENGINE_CONFIG.port;
    const startupTimeoutMs = readOptionalInteger(raw.startupTimeoutMs, "engine.startupTimeoutMs", { min: 1_000 }) ?? DEFAULT_ENGINE_CONFIG.startupTimeoutMs;
    const requestTimeoutMs = readOptionalInteger(raw.requestTimeoutMs, "engine.requestTimeoutMs", { min: 0 }) ?? DEFAULT_ENGINE_CONFIG.requestTimeoutMs;
    const hybridFallback = readOptionalBoolean(raw.hybridFallback, "engine.hybridFallback") ?? DEFAULT_ENGINE_CONFIG.hybridFallback;
    const enrichFormula = readOptionalBoolean(raw.enrichFormula, "engine.enrichFormula") ?? DEFAULT_ENGINE_CONFIG.enrichFormula;
    const enrichPictureDescription = readOptionalBoolean(raw.enrichPictureDescription, "engine.enrichPictureDescription") ?? DEFAULT_ENGINE_CONFIG.enrichPictureDescription;
    const forceOcr = readOptionalBoolean(raw.forceOcr, "engine.forceOcr") ?? DEFAULT_ENGINE_CONFIG.forceOcr;
    const ocrLang = readOptionalString(raw.ocrLang, "engine.ocrLang");
    const device = readOptionalEnum(raw.device, "engine.device", DEVICE_VALUES) ?? DEFAULT_ENGINE_CONFIG.device;

    return {
        hybrid,
        hybridMode,
        host,
        port,
        startupTimeoutMs,
        requestTimeoutMs,
        hybridFallback,
        enrichFormula,
        enrichPictureDescription,
        forceOcr,
        ocrLang,
        device,
    };
}

export function resolveImagesConfig(raw: unknown): ImagesConfig {
    if (raw === undefined) {
        return { ...DEFAULT_IMAGES_CONFIG };
    }
    if (!isRecord(raw)) {
        throw new TranscribeError("INVALID_CONFIG", "transcribe-cli: config images must be a JSON object.");
    }

    const output = readOptionalEnum(raw.output, "images.output", IMAGE_OUTPUT_VALUES) ?? DEFAULT_IMAGES_CONFIG.output;
    const format = readOptionalEnum(raw.format, "images.format", IMAGE_FORMAT_VALUES) ?? DEFAULT_IMAGES_CONFIG.format;

    return { output: output as ImagesConfig["output"], format: format as ImagesConfig["format"] };
}

function cloneDefaults(): TranscribeConfig {
    return { engine: { ...DEFAULT_ENGINE_CONFIG }, images: { ...DEFAULT_IMAGES_CONFIG } };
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

function readOptionalEnum(value: unknown, key: string, allowed: Set<string>): string | undefined {
    const parsed = readOptionalString(value, key);
    if (parsed === undefined) {
        return undefined;
    }
    if (!allowed.has(parsed)) {
        throw new TranscribeError(
            "INVALID_CONFIG",
            `transcribe-cli: config ${key} must be one of: ${[...allowed].join(", ")}.`,
        );
    }
    return parsed;
}

function readOptionalInteger(value: unknown, key: string, bounds: { min?: number; max?: number }): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== "number" || !Number.isInteger(value)) {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must be an integer.`);
    }
    if (bounds.min !== undefined && value < bounds.min) {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must be at least ${bounds.min}.`);
    }
    if (bounds.max !== undefined && value > bounds.max) {
        throw new TranscribeError("INVALID_CONFIG", `transcribe-cli: config ${key} must be at most ${bounds.max}.`);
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
