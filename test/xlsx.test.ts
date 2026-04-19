import { afterEach, describe, expect, it } from "vitest";
import { transcribeXlsx } from "../lib/normalize/xlsx.js";
import { createTempDir, removeTempDir, writeWorkbookFixture } from "./helpers.js";

describe("XLSX transcription", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("renders one markdown table per sheet", () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeWorkbookFixture(directory);

        const markdown = transcribeXlsx(filePath);

        expect(markdown).toContain("## Summary");
        expect(markdown).toContain("| Name | Score |");
        expect(markdown).toContain("| Alpha | 10 |");
        expect(markdown).toContain("## Details");
        expect(markdown).toContain("| Item | Value |");
    });
});
