import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../lib/app.js";
import { transcribeWithBridge } from "../lib/normalize/image.js";
import {
    writeBmpFixture,
    createStdin,
    createTempDir,
    removeTempDir,
    writeMockPythonBridgeLayout,
    writePngFixture,
    writePdfFixture,
    writeWebpFixture,
    writeWorkbookFixture,
} from "./helpers.js";

describe("bridge orchestration", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("routes raw images through the bridge and prints markdown", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        writeMockPythonBridgeLayout(directory);
        const filePath = writePngFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot: directory,
            bridgeRunner: async ({ inputPath, backend }) => ({
                stdout: `# Parsed ${inputPath}\n\nModel: ${backend.model}`,
                stderr: "",
                exitCode: 0,
            }),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("# Parsed");
        expect(result.stdout).toContain("GLM-OCR-bf16");
        expect(result.stderr).toContain("format=image");
    });

    it("maps backend failures to clear CLI errors", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        writeMockPythonBridgeLayout(directory);
        const filePath = writePngFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot: directory,
            bridgeRunner: async () => ({
                stdout: "",
                stderr: "transcribe-cli: oMLX is unreachable at http://localhost:8000. Check `lsof -i :8000`.",
                exitCode: 3,
            }),
        });

        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("oMLX is unreachable");
    });

    it("fails fast when the package venv is missing", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        mkdirSync(join(directory, "python"), { recursive: true });
        const filePath = writePngFixture(directory);

        await expect(transcribeWithBridge({
            filePath,
            packageRoot: directory,
            backend: {
                provider: "omlx",
                api_host: "localhost",
                api_port: 8000,
                api_path: "/v1/chat/completions",
                model: "GLM-OCR-bf16",
            },
        })).rejects.toThrow(/uv venv --python 3\.12 --seed \.venv/);
    });

    it("keeps deterministic formats on the Node-only path", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const filePath = writeWorkbookFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot: directory,
            bridgeRunner: async () => {
                throw new Error("image bridge should not run for XLSX");
            },
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("## Summary");
    });

    it("routes BMP files through the bridge", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        writeMockPythonBridgeLayout(directory);
        const filePath = writeBmpFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot: directory,
            bridgeRunner: async ({ inputPath }) => ({
                stdout: `# Parsed ${inputPath}`,
                stderr: "",
                exitCode: 0,
            }),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("# Parsed");
        expect(result.stderr).toContain("format=image");
    });

    it("routes WebP files through the bridge", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        writeMockPythonBridgeLayout(directory);
        const filePath = writeWebpFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot: directory,
            bridgeRunner: async ({ inputPath }) => ({
                stdout: `# Parsed ${inputPath}`,
                stderr: "",
                exitCode: 0,
            }),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("# Parsed");
        expect(result.stderr).toContain("format=image");
    });

    it("maps encrypted-PDF bridge failures to a clear CLI error", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        writeMockPythonBridgeLayout(directory);
        const filePath = writePdfFixture(directory);

        const result = await runCli({
            argv: [filePath],
            stdin: createStdin("", true),
            cwd: directory,
            packageRoot: directory,
            bridgeRunner: async () => ({
                stdout: "",
                stderr: "transcribe-cli: the PDF is encrypted. Decrypt it first with `qpdf --decrypt input.pdf output.pdf`.",
                exitCode: 7,
            }),
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("PDF is encrypted");
        expect(result.stderr).toContain("qpdf --decrypt");
    });
});
