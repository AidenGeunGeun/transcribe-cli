import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Receipt } from "./types.js";

/**
 * Create the per-run output directory under the system temp dir. Named after the
 * input stem with a unique suffix, so it never collides and stays readable after
 * the process exits (it is never cleaned up by the CLI).
 */
export function createOutputDir(stem: string): string {
    const safeStem = sanitizeStem(stem);
    return mkdtempSync(join(tmpdir(), `transcribe-cli-${safeStem}-`));
}

/** Write a text artifact into the output dir and return its path. */
export function writeArtifact(outputDir: string, fileName: string, contents: string): string {
    const filePath = join(outputDir, fileName);
    writeFileSync(filePath, contents.endsWith("\n") ? contents : `${contents}\n`, "utf-8");
    return filePath;
}

/** Render the stdout receipt: deterministic, pretty-printed JSON. */
export function renderReceipt(receipt: Receipt): string {
    return `${JSON.stringify(receipt, null, 2)}\n`;
}

function sanitizeStem(stem: string): string {
    const safe = stem.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 60);
    return safe.length > 0 ? safe : "output";
}
