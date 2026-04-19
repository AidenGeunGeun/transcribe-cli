import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../lib/app.js";
import { createStdin, createTempDir, getPackageRoot, removeTempDir, writeTextPdfFixture } from "./helpers.js";

const PDF_FIXTURE = process.env.TRANSCRIBE_OMLX_PDF ?? "/tmp/transcribe-tests/attention.pdf";
const SCANNED_PDF_FIXTURE = process.env.TRANSCRIBE_OMLX_SCANNED_PDF ?? "/tmp/transcribe-tests/attention-scanned.pdf";
const HAS_PDF_FIXTURE = existsSync(PDF_FIXTURE);
const HAS_SCANNED_FIXTURE = existsSync(SCANNED_PDF_FIXTURE);
const OMLX_READY = canReachOmlx();
const maybePaperIt = it.skipIf(!HAS_PDF_FIXTURE || !OMLX_READY);
const maybeScannedIt = it.skipIf(!HAS_SCANNED_FIXTURE || !OMLX_READY);

describe("pdf integration", () => {
    const tempDirs: string[] = [];

    afterEach(() => {
        while (tempDirs.length > 0) {
            removeTempDir(tempDirs.pop() as string);
        }
    });

    maybePaperIt("routes born-digital math PDFs per page without losing OCR math output", async () => {
        const result = await runCli({
            argv: [PDF_FIXTURE],
            stdin: createStdin("", true),
            packageRoot: getPackageRoot(),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBeGreaterThan(10_000);
        expect(result.stdout).toContain("## Abstract");
        expect(result.stdout).toMatch(/\\frac|\\operatorname/);
        expect(result.stdout).toContain("softmax");
        expect(result.stdout).not.toContain("QK T Attention(Q,K,V)");
        expect(result.stdout).toMatch(/!\[[^\]]*\]\(imgs\//);
        expect(result.stdout).toContain("<!-- transcribe-cli: formula did not compile:");
        expect(result.stderr).toMatch(/transcribe-cli: page \d+\/\d+/);
        expect(result.stderr).toContain("format=pdf");
        expect(result.stderr).toContain("pdf-type=TextBased");
        expect(result.stderr).toMatch(/native-pages=([1-9]|1\d)/);
        expect(result.stderr).toMatch(/ocr-pages=([1-9]|1\d)/);
        expect(result.stderr).toMatch(/math-escalated-pages=([1-9]|1\d)/);
        expect(result.stderr).toMatch(/merged_paragraphs=([2-9]|\d{2,})|merged_tables=([1-9]|\d{2,})/);
    }, 360000);

    maybeScannedIt("keeps scanned PDFs on the full OCR path", async () => {
        const result = await runCli({
            argv: [SCANNED_PDF_FIXTURE],
            stdin: createStdin("", true),
            packageRoot: getPackageRoot(),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBeGreaterThan(10_000);
        expect(result.stdout).toContain("## Abstract");
        expect(result.stdout).toMatch(/\\frac|\\operatorname/);
        expect(result.stderr).toMatch(/transcribe-cli: page 1\/15/);
        expect(result.stderr).toContain("pdf-type=Scanned");
        expect(result.stderr).toContain("native-pages=0");
        expect(result.stderr).toContain("ocr-pages=15");
        expect(result.stderr).toContain("math-escalated-pages=0");
    }, 360000);

    it("finishes a clean prose PDF in seconds on the native path", async () => {
        const directory = createTempDir();
        tempDirs.push(directory);
        const prosePdf = writeTextPdfFixture(directory, "calibration-prose.pdf");

        const startedAt = Date.now();
        const result = await runCli({
            argv: [prosePdf],
            stdin: createStdin("", true),
            packageRoot: getPackageRoot(),
        });
        const elapsedMs = Date.now() - startedAt;

        // Calibration fixture: a generated three-page plain-prose PDF built from repeated narrative paragraphs.
        // On the Phase 6 reference run this stayed fully native and completed in about 0.14s wall-clock.
        expect(result.exitCode).toBe(0);
        expect(elapsedMs).toBeLessThan(5_000);
        expect(result.stdout).toContain("The voyage archive preserves mission logs");
        expect(result.stderr).toContain("pdf-type=TextBased");
        expect(result.stderr).toContain("native-pages=3");
        expect(result.stderr).toContain("ocr-pages=0");
        expect(result.stderr).toContain("math-escalated-pages=0");
    });
});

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
