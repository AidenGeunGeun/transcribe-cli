import type { VerificationConfig, VerificationStats } from "../types.js";
import { verifyMarkdownFormulas } from "./formula.js";
import { verifyMarkdownTables } from "./table.js";
import { verifyMarkdownTextBlocks, verifyTextRegion } from "./text.js";

export interface ContentVerificationResult {
    markdown: string;
    stats: VerificationStats;
    issueKinds: Set<"formula" | "table" | "text">;
}

export function verifyMarkdownOutput(markdown: string, config: VerificationConfig): ContentVerificationResult {
    let updated = markdown;
    const stats = createVerificationStats();
    const issueKinds = new Set<"formula" | "table" | "text">();

    if (config.formula_render) {
        const result = verifyMarkdownFormulas(updated);
        updated = result.markdown;
        stats.formulaFlags += result.issues.length;
        if (result.issues.length > 0) {
            issueKinds.add("formula");
        }
    }

    if (config.table_structure) {
        const result = verifyMarkdownTables(updated);
        updated = result.markdown;
        stats.tableFlags += result.issues.length;
        if (result.issues.length > 0) {
            issueKinds.add("table");
        }
    }

    if (config.text_heuristics) {
        const result = verifyMarkdownTextBlocks(updated, config.long_text_min_chars);
        updated = result.markdown;
        stats.textFlags += result.issues.length;
        if (result.issues.length > 0) {
            issueKinds.add("text");
        }
    }

    stats.totalFlags = stats.formulaFlags + stats.tableFlags + stats.textFlags;

    return {
        markdown: updated,
        stats,
        issueKinds,
    };
}

export function verifyModelRegionContent(options: {
    markdown: string;
    label: string;
    config: VerificationConfig;
}): ContentVerificationResult {
    let updated = options.markdown;
    const stats = createVerificationStats();
    const issueKinds = new Set<"formula" | "table" | "text">();

    if (options.config.formula_render) {
        const result = verifyMarkdownFormulas(updated);
        updated = result.markdown;
        stats.formulaFlags += result.issues.length;
        if (result.issues.length > 0) {
            issueKinds.add("formula");
        }
    }

    if (options.config.table_structure) {
        const result = verifyMarkdownTables(updated);
        updated = result.markdown;
        stats.tableFlags += result.issues.length;
        if (result.issues.length > 0) {
            issueKinds.add("table");
        }
    }

    if (options.config.text_heuristics && options.label === "text") {
        const result = verifyTextRegion(updated, options.config.long_text_min_chars);
        updated = result.markdown;
        stats.textFlags += result.issues.length;
        if (result.issues.length > 0) {
            issueKinds.add("text");
        }
    }

    stats.totalFlags = stats.formulaFlags + stats.tableFlags + stats.textFlags;

    return {
        markdown: updated,
        stats,
        issueKinds,
    };
}

export { buildFormulaMarker, findFormulaIssues } from "./formula.js";
export { buildTableMarker, countPipeTableColumns, validatePipeTable } from "./table.js";
export { buildTextMarker, detectSuspiciousText } from "./text.js";

function createVerificationStats(): VerificationStats {
    return {
        formulaFlags: 0,
        tableFlags: 0,
        textFlags: 0,
        totalFlags: 0,
    };
}
