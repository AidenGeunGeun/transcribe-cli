import { describe, expect, it } from "vitest";
import { convertCsvFileToMarkdown, convertCsvTextToMarkdown } from "../lib/csv.js";
import { createTempDir, removeTempDir, writeCsvFixture } from "./helpers.js";

describe("convertCsvTextToMarkdown", () => {
    it("renders a header, separator, and body rows", () => {
        const { markdown, rows, columns } = convertCsvTextToMarkdown("Name,Score\nAlpha,10\nBeta,20\n", ",");
        expect(markdown).toBe("| Name | Score |\n| --- | --- |\n| Alpha | 10 |\n| Beta | 20 |\n");
        expect(rows).toBe(3);
        expect(columns).toBe(2);
    });

    it("honors quoted fields with embedded commas, newlines, and escaped quotes", () => {
        const text = 'a,b\n"x, y","line1\nline2"\n"she said ""hi""",z\n';
        const { markdown } = convertCsvTextToMarkdown(text, ",");
        expect(markdown).toContain("| x, y | line1 line2 |");
        expect(markdown).toContain('| she said "hi" | z |');
    });

    it("escapes pipe characters inside cells", () => {
        const { markdown } = convertCsvTextToMarkdown("a,b\nleft|right,2\n", ",");
        expect(markdown).toContain("| left\\|right | 2 |");
    });

    it("pads ragged rows to the widest column count", () => {
        const { markdown, columns } = convertCsvTextToMarkdown("a,b,c\n1,2\n", ",");
        expect(columns).toBe(3);
        expect(markdown).toContain("| 1 | 2 |  |");
    });

    it("supports tab-delimited input", () => {
        const { markdown } = convertCsvTextToMarkdown("a\tb\n1\t2\n", "\t");
        expect(markdown).toContain("| a | b |");
        expect(markdown).toContain("| 1 | 2 |");
    });

    it("strips a UTF-8 BOM from the first header cell", () => {
        const { markdown } = convertCsvTextToMarkdown("\uFEFFName,Score\nA,1\n", ",");
        expect(markdown.startsWith("| Name | Score |")).toBe(true);
    });

    it("throws on empty input", () => {
        expect(() => convertCsvTextToMarkdown("", ",")).toThrow(/no rows/);
    });
});

describe("convertCsvFileToMarkdown", () => {
    it("reads a .csv file and converts it", () => {
        const dir = createTempDir();
        try {
            const path = writeCsvFixture(dir, "x,y\n1,2\n");
            const { markdown, rows } = convertCsvFileToMarkdown(path);
            expect(markdown).toContain("| x | y |");
            expect(rows).toBe(2);
        } finally {
            removeTempDir(dir);
        }
    });

    it("uses tab delimiter for .tsv files", () => {
        const dir = createTempDir();
        try {
            const path = writeCsvFixture(dir, "x\ty\n1\t2\n", "data.tsv");
            const { columns } = convertCsvFileToMarkdown(path);
            expect(columns).toBe(2);
        } finally {
            removeTempDir(dir);
        }
    });
});
