import { afterEach, describe, expect, it, vi } from "vitest";
import { transcribeDocx } from "../lib/normalize/docx.js";
import { createTempDir, removeTempDir, writeFakeDocxFixture } from "./helpers.js";

describe("DOCX transcription", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("invokes pandoc with the expected arguments", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeFakeDocxFixture(directory);
        const runner = vi.fn(async () => ({
            stdout: "# Report\n\nHello world\n",
            stderr: "",
            exitCode: 0,
        }));

        const markdown = await transcribeDocx(filePath, runner);

        expect(markdown).toBe("# Report\n\nHello world");
        expect(runner).toHaveBeenCalledWith("pandoc", ["--from", "docx", "--to", "markdown", "--wrap=none", filePath]);
    });

    it("returns a clear install hint when pandoc is missing", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeFakeDocxFixture(directory);

        await expect(
            transcribeDocx(filePath, async () => {
                const error = new Error("spawn pandoc ENOENT") as NodeJS.ErrnoException;
                error.code = "ENOENT";
                throw error;
            }),
        ).rejects.toThrow("brew install pandoc");
    });
});
