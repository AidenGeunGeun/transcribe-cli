import { existsSync, readFileSync } from "node:fs";
import { TranscribeError } from "./errors.js";
import type { BridgeMetadata, BridgeRegionJson } from "./types.js";

export function loadBridgeMetadata(jsonPath: string): BridgeMetadata {
    if (!existsSync(jsonPath)) {
        throw new TranscribeError("BRIDGE_FAILED", `transcribe-cli: bridge metadata file is missing: ${jsonPath}`);
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(jsonPath, "utf-8"));
    } catch (error) {
        throw new TranscribeError(
            "BRIDGE_FAILED",
            `transcribe-cli: bridge metadata could not be decoded: ${error instanceof Error ? error.message : "unknown error"}`,
        );
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new TranscribeError("BRIDGE_FAILED", "transcribe-cli: bridge metadata must be a JSON object.");
    }

    const record = parsed as Record<string, unknown>;
    const inputKind = record.input_kind;
    if (inputKind !== "image" && inputKind !== "pdf") {
        throw new TranscribeError("BRIDGE_FAILED", "transcribe-cli: bridge metadata is missing a valid input_kind.");
    }

    const sourcePath = record.source_path;
    const totalPages = record.total_pages;
    const successfulPages = record.successful_pages;
    const failedPages = record.failed_pages;
    const jsonResult = record.json_result;

    if (typeof sourcePath !== "string" || sourcePath.trim().length === 0) {
        throw new TranscribeError("BRIDGE_FAILED", "transcribe-cli: bridge metadata is missing source_path.");
    }

    if (typeof totalPages !== "number" || !Number.isInteger(totalPages) || totalPages <= 0) {
        throw new TranscribeError("BRIDGE_FAILED", "transcribe-cli: bridge metadata is missing total_pages.");
    }

    return {
        input_kind: inputKind,
        source_path: sourcePath,
        total_pages: totalPages,
        successful_pages: Array.isArray(successfulPages) ? successfulPages.filter(isInteger) : [],
        failed_pages: isStringRecord(failedPages) ? failedPages : {},
        json_result: Array.isArray(jsonResult) ? jsonResult.map(normalizePageResult) : [],
    };
}

function normalizePageResult(page: unknown): BridgeRegionJson[] {
    if (!Array.isArray(page)) {
        return [];
    }

    return page
        .filter((item) => item && typeof item === "object" && !Array.isArray(item))
        .map((item) => {
            const region = item as Record<string, unknown>;
            return {
                index: isInteger(region.index) ? region.index : undefined,
                label: typeof region.label === "string" ? region.label : undefined,
                content: typeof region.content === "string" ? region.content : undefined,
                bbox_2d: Array.isArray(region.bbox_2d) ? region.bbox_2d.filter((value) => typeof value === "number") as number[] : null,
                image_path: typeof region.image_path === "string" ? region.image_path : undefined,
            };
        });
}

function isStringRecord(value: unknown): value is Record<string, string> {
    return Boolean(value)
        && typeof value === "object"
        && !Array.isArray(value)
        && Object.values(value as Record<string, unknown>).every((entry) => typeof entry === "string");
}

function isInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value);
}
