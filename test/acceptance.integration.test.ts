import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { BridgeMetadata } from "../lib/types.js";
import {
    removeTempDir,
    writeGifFixture,
    writeHwpxFixture,
    writePdfFixture,
    writeTextFixture,
    writeWorkbookFixture,
} from "./helpers.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const distCli = join(packageRoot, "dist", "cli.js");
const imageFixture = process.env.TRANSCRIBE_OMLX_IMAGE ?? "/tmp/omlx-test.png";
const pdfFixture = process.env.TRANSCRIBE_OMLX_PDF ?? "/tmp/transcribe-tests/attention.pdf";
const hasImageFixture = existsSync(imageFixture);
const hasPdfFixture = existsSync(pdfFixture);
const omlxReady = canReachOmlx();
const maybeImageIt = it.skipIf(!hasImageFixture || !omlxReady);
const maybePdfIt = it.skipIf(!hasPdfFixture || !omlxReady);

describe("acceptance integration", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    it("transcribes a real DOCX fixture through the built CLI", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-docx-");
        const filePath = createDocxFixture(directory);

        const result = await runCli([filePath], { cwd: "/tmp" });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("Study Notes");
        expect(result.stdout).toContain("Equation coverage is still manual.");
        expect(result.stderr).toContain("format=docx");
    });

    it("transcribes a real XLSX fixture through the built CLI", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-xlsx-");
        const filePath = writeWorkbookFixture(directory);

        const result = await runCli([filePath], { cwd: "/tmp" });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("## Summary");
        expect(result.stdout).toContain("| Name | Score |");
        expect(result.stdout).toContain("## Details");
        expect(result.stderr).toContain("format=xlsx");
    });

    it("transcribes a real HWPX fixture through the built CLI", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-hwpx-");
        const filePath = await writeHwpxFixture(directory);

        const result = await runCli([filePath], { cwd: "/tmp" });

        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("계획서");
        expect(result.stdout).toContain("속도");
        expect(result.stdout).toContain("정확도");
        expect(result.stderr).toContain("format=hwpx");
    });

    maybeImageIt("transcribes a real PNG fixture through the bridge", async () => {
        const result = await runCli([imageFixture], { cwd: "/tmp", timeoutMs: 180_000 });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBeGreaterThan(100);
        expect(result.stdout).toMatch(/Web Search MCP|Exa MCP/i);
        expect(result.stderr).toContain("format=image");
    }, 180_000);

    maybePdfIt("transcribes a real PDF fixture through the bridge with verification markers", async () => {
        const result = await runCli([pdfFixture], { cwd: "/tmp", timeoutMs: 360_000 });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBeGreaterThan(10_000);
        expect(result.stdout).toContain("## Abstract");
        expect(result.stdout).toMatch(/\\frac|\\operatorname/);
        expect(result.stdout).toContain("\n\n---\n\n");
        expect(result.stdout).toContain("<!-- transcribe-cli: formula did not compile:");
        expect(result.stdout).toMatch(/!\[[^\]]*\]\(imgs\//);
        expect(result.stderr).toMatch(/transcribe-cli: page \d+\/\d+/);
        expect(result.stderr).toContain("format=pdf");
        expect(result.stderr).toContain("pdf-type=TextBased");
        expect(result.stderr).toMatch(/native-pages=([1-9]|1\d)/);
        expect(result.stderr).toMatch(/ocr-pages=([1-9]|1\d)/);
        expect(result.stderr).toMatch(/math-escalated-pages=([1-9]|1\d)/);
        expect(result.stderr).toMatch(/merged_paragraphs=([2-9]|\d{2,})|merged_tables=([1-9]|\d{2,})/);
    }, 360_000);

    it("exits cleanly when --verify needs OpenRouter but the key is missing", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-missing-key-");
        const inputPath = writePdfFixture(directory, "flagged.pdf");
        const metadataPath = writeBridgeMetadata(directory, inputPath);
        const fakePackageRoot = createFakeBridgePackageRoot(directory, metadataPath);

        const result = await runCli([inputPath, "--verify"], {
            cwd: "/tmp",
            env: {
                TRANSCRIBE_PACKAGE_ROOT: fakePackageRoot,
                OPENROUTER_API_KEY: "",
                TRANSCRIBE_TEST_METADATA_PATH: metadataPath,
            },
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("OPENROUTER_API_KEY");
        expect(result.stderr).toContain("openrouter.ai/keys");
    });

    it("rejects GIF input with a clear message", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-gif-");
        const filePath = writeGifFixture(directory);

        const result = await runCli([filePath], { cwd: "/tmp" });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("animated formats are not document inputs");
    });

    it("rejects an encrypted PDF with a clear decrypt message", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-encrypted-");
        const filePath = writePdfFixture(directory, "encrypted.pdf");
        const fakePackageRoot = createEncryptedPdfBridgePackageRoot(directory);

        const result = await runCli([filePath], {
            cwd: "/tmp",
            env: {
                TRANSCRIBE_PACKAGE_ROOT: fakePackageRoot,
            },
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("PDF is encrypted");
        expect(result.stderr).toContain("qpdf --decrypt");
    });

    it("rejects unsupported extensions", async () => {
        const directory = createTrackedTempDir(tempDirs, "transcribe-unsupported-");
        const filePath = writeTextFixture(directory);

        const result = await runCli([filePath], { cwd: "/tmp" });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("unsupported format");
    });

    it("rejects missing files", async () => {
        const result = await runCli(["/definitely/missing/file.docx"], { cwd: "/tmp" });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("file not found");
    });
});

function createTrackedTempDir(tempDirs: string[], prefix: string): string {
    const directory = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(directory);
    return directory;
}

function createDocxFixture(directory: string): string {
    const markdownPath = join(directory, "sample.md");
    const docxPath = join(directory, "sample.docx");
    writeFileSync(markdownPath, "# Study Notes\n\nEquation coverage is still manual.\n", "utf-8");
    execFileSync("pandoc", ["--from", "markdown", "--to", "docx", "--output", docxPath, markdownPath], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
    });
    return docxPath;
}

function writeBridgeMetadata(directory: string, sourcePath: string): string {
    const metadata: BridgeMetadata = {
        input_kind: "pdf",
        source_path: sourcePath,
        total_pages: 1,
        successful_pages: [1],
        failed_pages: {},
        json_result: [[{
            index: 0,
            label: "formula",
            content: "$$\n\\frac{a}{b\n$$",
            bbox_2d: [10, 20, 300, 200],
        }]],
    };

    const metadataPath = join(directory, "bridge-metadata.json");
    writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf-8");
    return metadataPath;
}

function createFakeBridgePackageRoot(directory: string, metadataPath: string): string {
    const fakeRoot = createScriptedBridgePackageRoot(directory, [
        "printf '$$\\n\\\\frac{a}{b\\n$$\\n'",
        "printf 'transcribe-cli: json-result-path %s\\n' \"${TRANSCRIBE_TEST_METADATA_PATH}\" >&2",
    ]);

    if (!existsSync(metadataPath)) {
        throw new Error(`Missing bridge metadata fixture at ${metadataPath}`);
    }

    return fakeRoot;
}

function createEncryptedPdfBridgePackageRoot(directory: string): string {
    return createScriptedBridgePackageRoot(directory, [
        "printf 'transcribe-cli: the PDF is encrypted. Decrypt it first with `qpdf --decrypt input.pdf output.pdf`.\\n' >&2",
        "exit 7",
    ]);
}

function createScriptedBridgePackageRoot(directory: string, scriptLines: string[]): string {
    const fakeRoot = join(directory, `fake-package-root-${scriptLines.length}`);
    const pythonBinDir = join(fakeRoot, ".venv", "bin");
    const pythonBridgeDir = join(fakeRoot, "python");

    mkdirSync(pythonBinDir, { recursive: true });
    mkdirSync(pythonBridgeDir, { recursive: true });

    writeFileSync(join(fakeRoot, "config.jsonc"), JSON.stringify({}, null, 2), "utf-8");
    writeFileSync(join(pythonBridgeDir, "glmocr_bridge.py"), "print('bridge placeholder')\n", "utf-8");
    writeFileSync(join(pythonBinDir, "python"), [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        ...scriptLines,
    ].join("\n"), "utf-8");
    chmodSync(join(pythonBinDir, "python"), 0o755);

    return fakeRoot;
}

function runCli(
    args: string[],
    options: { cwd: string; env?: NodeJS.ProcessEnv; stdinText?: string; timeoutMs?: number },
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [distCli, ...args], {
            cwd: options.cwd,
            env: {
                ...process.env,
                ...options.env,
            },
            stdio: ["pipe", "pipe", "pipe"],
        });

        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        const timeoutMs = options.timeoutMs ?? 60_000;
        const timer = setTimeout(() => {
            child.kill("SIGTERM");
            reject(new Error(`transcribe-cli process timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        child.stdout.on("data", (chunk) => {
            stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        child.stderr.on("data", (chunk) => {
            stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        child.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on("close", (exitCode) => {
            clearTimeout(timer);
            resolve({
                exitCode: exitCode ?? 1,
                stdout: Buffer.concat(stdoutChunks).toString("utf-8"),
                stderr: Buffer.concat(stderrChunks).toString("utf-8"),
            });
        });

        if (options.stdinText) {
            child.stdin.write(options.stdinText, "utf-8");
        }
        child.stdin.end();
    });
}

function canReachOmlx(): boolean {
    try {
        const settingsPath = join(homedir(), ".omlx", "settings.json");
        const apiKey = JSON.parse(readFileSync(settingsPath, "utf-8")).auth?.api_key;
        if (typeof apiKey !== "string" || apiKey.length === 0) {
            return false;
        }

        const probe = [
            "const http = require('node:http');",
            "const req = http.request({ hostname: 'localhost', port: 8000, path: '/v1/models', headers: { Authorization: `Bearer ${process.env.OMLX_API_KEY}` } }, (res) => { process.exit(res.statusCode === 200 ? 0 : 1); });",
            "req.on('error', () => process.exit(1));",
            "req.end();",
        ].join("\n");

        return spawnSync(process.execPath, ["-e", probe], {
            env: {
                ...process.env,
                OMLX_API_KEY: apiKey,
            },
            stdio: "ignore",
        }).status === 0;
    } catch {
        return false;
    }
}
