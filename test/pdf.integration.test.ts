import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../lib/app.js";
import { createStdin, getPackageRoot } from "./helpers.js";

const PDF_FIXTURE = process.env.TRANSCRIBE_OMLX_PDF ?? "/tmp/transcribe-tests/attention.pdf";
const HAS_FIXTURE = existsSync(PDF_FIXTURE);
const OMLX_READY = HAS_FIXTURE && canReachOmlx();
const maybeIt = it.skipIf(!HAS_FIXTURE || !OMLX_READY);

describe("pdf integration", () => {
    maybeIt("runs the real glmocr bridge on a real PDF when oMLX is available", async () => {
        const result = await runCli({
            argv: [PDF_FIXTURE],
            stdin: createStdin("", true),
            packageRoot: getPackageRoot(),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBeGreaterThan(10_000);
        expect(result.stdout).toContain("## Abstract");
        expect(result.stdout).toMatch(/\\frac|\\operatorname/);
        expect(result.stdout).toMatch(/!\[[^\]]*\]\(imgs\//);
        expect(result.stdout).toContain("<!-- transcribe-cli: formula did not compile:");
        expect(result.stderr).toMatch(/transcribe-cli: page 1\/\d+/);
        expect(result.stderr).toContain("format=pdf");
        expect(result.stderr).toMatch(/merged_paragraphs=([2-9]|\d{2,})|merged_tables=([1-9]|\d{2,})/);
    }, 360000);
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
