import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../lib/app.js";
import {
    createStdin,
    createTempDir,
    getPackageRoot,
    removeTempDir,
    writeBridgeMetadataFixture,
    writeFakeDocxFixture,
    writeGifFixture,
    writePdfFixture,
    writeTextFixture,
    writeWorkbookFixture,
} from "./helpers.js";

describe("CLI", () => {
    const packageRoot = getPackageRoot();
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("supports JSON input on argv", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeWorkbookFixture(directory);

        const result = await runCli({
            argv: [JSON.stringify({ input: filePath })],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("## Summary");
        expect(result.stderr).toContain("format=xlsx");
    });

    it("supports JSON input on stdin", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeWorkbookFixture(directory);

        const result = await runCli({
            argv: [],
            stdin: createStdin(JSON.stringify({ input: filePath })),
            cwd: directory,
            packageRoot,
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("## Details");
    });

    it("routes PDFs through the OCR bridge when the fast path is unavailable", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writePdfFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
            bridgeRunner: async ({ inputPath }) => ({
                stdout: `# Parsed ${inputPath}\n\n## Abstract\n`,
                stderr: "transcribe-cli: page 1/1\n",
                exitCode: 0,
            }),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("## Abstract");
        expect(result.stderr).toContain("page 1/1");
        expect(result.stderr).toContain("format=pdf");
        expect(result.stderr).toContain("pdf-type=");
    });

    it("rejects GIF input with a clear document-format message", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeGifFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("animated formats are not document inputs");
    });

    it("returns a clear unsupported-format error", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeTextFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("unsupported format");
    });

    it("returns a clear file-not-found error", async () => {
        const result = await runCli({
            argv: ["/definitely/missing/file.docx"],
            stdin: createStdin("", true),
            packageRoot,
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("file not found");
    });

    it("returns help and version", async () => {
        const help = await runCli({
            argv: ["--help"],
            stdin: createStdin("", true),
            packageRoot,
        });
        const version = await runCli({
            argv: ["--version"],
            stdin: createStdin("", true),
            packageRoot,
        });

        expect(help.exitCode).toBe(0);
        expect(help.stdout).toContain("Usage:");
        expect(help.stdout).toContain("Supported");
        expect(help.stdout).toContain(".pdf");
        expect(help.stdout).toContain(".bmp");
        expect(help.stdout).toContain(".webp");
        expect(help.stdout).not.toContain(".gif");
        expect(version.exitCode).toBe(0);
        expect(version.stdout.trim()).toBe("0.2.0");
    });

    it("does not require an OpenRouter key when --verify finds no flagged regions", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeWorkbookFixture(directory);

        const result = await runCli({
            argv: [filePath, "--verify"],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("## Summary");
        expect(result.stderr).toContain("remote_calls=0/0");
    });

    it("exits cleanly when --verify needs OpenRouter but the key is missing", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writePdfFixture(directory);
        const metadataPath = writeBridgeMetadataFixture(directory, {
            input_kind: "pdf",
            source_path: filePath,
            total_pages: 1,
            successful_pages: [1],
            failed_pages: {},
            json_result: [
                [
                    {
                        index: 0,
                        label: "formula",
                        content: "$$\n\\frac{a}{b\n$$",
                        bbox_2d: [10, 20, 300, 200],
                    },
                ],
            ],
        });

        const result = await runCli({
            argv: [filePath, "--verify"],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
            bridgeRunner: async () => ({
                stdout: "$$\n\\frac{a}{b\n$$",
                stderr: `transcribe-cli: json-result-path ${metadataPath}\n`,
                exitCode: 0,
            }),
            env: {},
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("OPENROUTER_API_KEY");
        expect(result.stderr).toContain("openrouter.ai/keys");
    });

    it("replaces flagged formulas through mocked OpenRouter verification", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writePdfFixture(directory);
        const metadataPath = writeBridgeMetadataFixture(directory, {
            input_kind: "pdf",
            source_path: filePath,
            total_pages: 1,
            successful_pages: [1],
            failed_pages: {},
            json_result: [
                [
                    {
                        index: 0,
                        label: "formula",
                        content: "$$\n\\frac{a}{b\n$$",
                        bbox_2d: [10, 20, 300, 200],
                    },
                ],
            ],
        });

        const result = await runCli({
            argv: [filePath, "--verify"],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
            bridgeRunner: async () => ({
                stdout: "$$\n\\frac{a}{b\n$$",
                stderr: `transcribe-cli: json-result-path ${metadataPath}\n`,
                exitCode: 0,
            }),
            env: {
                OPENROUTER_API_KEY: "test-key",
            },
            cropRunner: async () => Buffer.from("fake-image"),
            fetchImpl: async () => new Response(JSON.stringify({
                choices: [
                    {
                        message: {
                            content: "\\frac{a}{b}",
                        },
                    },
                ],
                usage: {
                    prompt_tokens: 100,
                    completion_tokens: 20,
                    total_tokens: 120,
                    cost: 0.00012,
                },
            }), {
                status: 200,
                headers: { "content-type": "application/json" },
            }),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("replaced with remote verification via google/gemini-3.1-flash-lite-preview");
        expect(result.stdout).toContain("\\frac{a}{b}");
        expect(result.stderr).toContain("remote_calls=1/1");
    });

    it("keeps flagged output visible when the remote retry request fails", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writePdfFixture(directory);
        const metadataPath = writeBridgeMetadataFixture(directory, {
            input_kind: "pdf",
            source_path: filePath,
            total_pages: 1,
            successful_pages: [1],
            failed_pages: {},
            json_result: [
                [
                    {
                        index: 0,
                        label: "formula",
                        content: "$$\n\\frac{a}{b\n$$",
                        bbox_2d: [10, 20, 300, 200],
                    },
                ],
            ],
        });

        const result = await runCli({
            argv: [filePath, "--verify"],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
            bridgeRunner: async () => ({
                stdout: "$$\n\\frac{a}{b\n$$",
                stderr: `transcribe-cli: json-result-path ${metadataPath}\n`,
                exitCode: 0,
            }),
            env: {
                OPENROUTER_API_KEY: "test-key",
            },
            cropRunner: async () => Buffer.from("fake-image"),
            fetchImpl: async () => {
                throw new Error("network down");
            },
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("region failed local and remote verification");
        expect(result.stdout).toContain("remote verification request failed");
        expect(result.stdout).toContain("formula did not compile");
        expect(result.stderr).toContain("remote_failed=1");
    });

    it("surfaces missing pandoc through the CLI", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeFakeDocxFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot,
            commandRunner: async () => {
                const error = new Error("spawn pandoc ENOENT") as NodeJS.ErrnoException;
                error.code = "ENOENT";
                throw error;
            },
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("brew install pandoc");
    });
});
