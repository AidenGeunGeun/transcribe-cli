import { afterEach, describe, expect, it } from "vitest";
import { transcribeHwp } from "../lib/normalize/hwp.js";
import { createTempDir, removeTempDir, writeHwpxFixture } from "./helpers.js";

describe("HWPX transcription", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("uses kordoc to return markdown for HWPX files", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = await writeHwpxFixture(directory);

        const markdown = await transcribeHwp(filePath);

        expect(markdown).toContain("계획서");
        expect(markdown).toContain("속도");
        expect(markdown).toContain("정확도");
    });
});
