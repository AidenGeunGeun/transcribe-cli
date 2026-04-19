import type { PostProcessStats, SupportedFormat } from "./types.js";

export function formatMeter(format: SupportedFormat, elapsedMs: number, stats: PostProcessStats, verifyRequested: boolean): string {
    const lines = [
        `transcribe-cli: format=${format} | flags=${stats.totalFlags} | merged_paragraphs=${stats.mergedParagraphs} | merged_tables=${stats.mergedTables} | elapsed=${formatElapsed(elapsedMs)}`,
    ];

    if (verifyRequested) {
        lines.push(
            `transcribe-cli: remote_calls=${stats.remoteCalls}/${stats.remoteEligibleRegions} | remote_resolved=${stats.remoteResolvedRegions} | remote_failed=${stats.remoteFailedRegions} | remote_budget_skipped=${stats.remoteSkippedBudget} | approx_cost_credits=${formatCredits(stats.remoteUsage.costCredits)} | remote_tokens=${stats.remoteUsage.totalTokens}`,
        );
    }

    return lines.join("\n");
}

function formatElapsed(elapsedMs: number): string {
    if (elapsedMs < 1000) {
        return `${elapsedMs}ms`;
    }

    return `${(elapsedMs / 1000).toFixed(1)}s`;
}

function formatCredits(value: number): string {
    if (value === 0) {
        return "0";
    }

    return value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}
