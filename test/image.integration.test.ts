import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../lib/app.js";
import { createStdin, getPackageRoot } from "./helpers.js";

const OMLX_FIXTURE = process.env.TRANSCRIBE_OMLX_IMAGE ?? "/tmp/omlx-test.png";
const HAS_FIXTURE = existsSync(OMLX_FIXTURE);
const OMLX_READY = HAS_FIXTURE && canReachOmlx();
const maybeIt = it.skipIf(!HAS_FIXTURE || !OMLX_READY);

describe("image integration", () => {
    maybeIt("runs the real glmocr bridge when oMLX is available", async () => {
        const result = await runCli({
            argv: [OMLX_FIXTURE],
            stdin: createStdin("", true),
            packageRoot: getPackageRoot(),
        });

        expect(result.exitCode).toBe(0);
        expect(result.stdout.length).toBeGreaterThan(100);
        expect(result.stdout).toMatch(/Web Search MCP|Exa MCP/i);
        expect(result.stderr).toContain("format=image");
    }, 180000);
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
