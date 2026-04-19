import { describe, expect, it } from "vitest";
import { assemblePdfMarkdown } from "../lib/assemble.js";

describe("cross-page assembly", () => {
    it("merges paragraphs split mid-sentence across page breaks", () => {
        const markdown = [
            "This paragraph ends without terminal punctuation",
            "continuing on the next page.",
        ].join("\n\n---\n\n");

        const result = assemblePdfMarkdown(markdown);

        expect(result.mergedParagraphs).toBe(1);
        expect(result.markdown).toBe("This paragraph ends without terminal punctuation continuing on the next page.");
    });

    it("does not merge when the next page starts with a heading", () => {
        const markdown = [
            "A paragraph ends without punctuation",
            "## 3 Results",
        ].join("\n\n---\n\n");

        const result = assemblePdfMarkdown(markdown);

        expect(result.mergedParagraphs).toBe(0);
        expect(result.markdown).toContain("\n\n---\n\n");
    });

    it("merges continuation tables with matching column counts", () => {
        const markdown = [
            [
                "| Name | Score |",
                "| --- | --- |",
                "| Alpha | 10 |",
            ].join("\n"),
            [
                "| Beta | 20 |",
                "| Gamma | 30 |",
            ].join("\n"),
        ].join("\n\n---\n\n");

        const result = assemblePdfMarkdown(markdown);

        expect(result.mergedTables).toBe(1);
        expect(result.markdown).not.toContain("\n\n---\n\n");
        expect(result.markdown).toContain("| Gamma | 30 |");
    });
});
