import type { MeterStats } from "./types.js";

export function formatMeter(stats: MeterStats, elapsedMs: number): string {
    const parts: string[] = [`transcribe-cli: format=${stats.format}`, `engine=${stats.engine}`];

    if (stats.mode) {
        parts.push(`mode=${stats.mode}`);
    }
    if (stats.backend) {
        parts.push(`backend=${stats.backend}`);
    }
    if (typeof stats.figureCount === "number") {
        parts.push(`figures=${stats.figureCount}`);
    }
    if (typeof stats.rows === "number") {
        parts.push(`rows=${stats.rows}`);
    }
    if (typeof stats.columns === "number") {
        parts.push(`columns=${stats.columns}`);
    }

    parts.push(`elapsed=${formatElapsed(elapsedMs)}`);
    return parts.join(" | ");
}

function formatElapsed(elapsedMs: number): string {
    if (elapsedMs < 1000) {
        return `${elapsedMs}ms`;
    }
    return `${(elapsedMs / 1000).toFixed(1)}s`;
}
