import { describe, expect, it } from "vitest";
import { DEFAULT_VERIFICATION_CONFIG } from "../lib/config.js";
import { verifyMarkdownOutput } from "../lib/verify/index.js";
import { detectSuspiciousText } from "../lib/verify/text.js";
import { validatePipeTable } from "../lib/verify/table.js";

describe("verification", () => {
    it("flags malformed formulas that KaTeX cannot parse", () => {
        const result = verifyMarkdownOutput("Before $\\frac{a}{b$ after", DEFAULT_VERIFICATION_CONFIG);

        expect(result.stats.formulaFlags).toBeGreaterThan(0);
        expect(result.markdown).toContain("<!-- transcribe-cli: formula did not compile:");
    });

    it("leaves valid formulas alone", () => {
        const result = verifyMarkdownOutput("$\\frac{a}{b}$", DEFAULT_VERIFICATION_CONFIG);

        expect(result.stats.formulaFlags).toBe(0);
        expect(result.markdown).not.toContain("formula did not compile");
    });

    it("flags malformed markdown tables", () => {
        const brokenTable = [
            "| Name | Score | Rank |",
            "| --- | --- | --- |",
            "| Alpha | 10 | 1 | extra |",
        ].join("\n");

        const result = verifyMarkdownOutput(brokenTable, DEFAULT_VERIFICATION_CONFIG);

        expect(result.stats.tableFlags).toBeGreaterThan(0);
        expect(result.markdown).toContain("table failed structure check");
    });

    it("flags pipe tables with a missing separator row", () => {
        const brokenTable = [
            "| Name | Score |",
            "| Alpha | 10 |",
            "| Beta | 20 |",
        ].join("\n");

        const result = verifyMarkdownOutput(brokenTable, DEFAULT_VERIFICATION_CONFIG);

        expect(result.stats.tableFlags).toBeGreaterThan(0);
        expect(result.markdown).toContain("missing separator row");
    });

    it("accepts well-formed markdown tables", () => {
        const validTable = [
            "| Name | Score |",
            "| --- | --- |",
            "| Alpha | 10 |",
            "| Beta | 20 |",
        ].join("\n");

        expect(validatePipeTable(validTable)).toBeNull();
    });

    it("detects repetition loops in long text", () => {
        const repeated = "LoopedText".repeat(5) + " ending";
        expect(detectSuspiciousText(repeated)).toContain("repetition loop");
    });

    it("detects language drift between Latin and non-Latin runs", () => {
        const left = "This academic paragraph stays in English with varied wording about transformers, gradients, and optimization across several clauses. ".repeat(4);
        const right = "The surrounding discussion continues in English with additional remarks about evaluation, ablations, and implementation details. ".repeat(4);
        const drift = `${left}${"漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字"}${right}`;
        expect(detectSuspiciousText(drift)).toContain("language drift");
    });

    it("does not flag normal Latin prose", () => {
        const prose = "This paragraph stays in one language and does not repeat itself in a suspicious way.";
        expect(detectSuspiciousText(prose)).toBeNull();
    });
});
