import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { runCli } from "../lib/app.js";
import { createTempDir, getPackageRoot } from "./helpers.js";

/**
 * Live native-mode conversion against the real opendataloader-pdf engine (requires Java).
 * Provide a PDF via TRANSCRIBE_TEST_PDF, or drop one at the default sample path, to run it.
 * Skips automatically when no fixture is available so CI stays green without assets.
 */
function locateTestPdf(): string | null {
    const fromEnv = process.env.TRANSCRIBE_TEST_PDF?.trim();
    if (fromEnv && existsSync(fromEnv)) {
        return fromEnv;
    }
    const fallback = "/tmp/odl-pdf/samples/pdf/lorem.pdf";
    return existsSync(fallback) ? fallback : null;
}

const testPdf = locateTestPdf();

describe.skipIf(testPdf === null)("runCli: live native PDF", () => {
    it("converts a real PDF and prints a receipt pointing at the artifacts", async () => {
        const result = await runCli({
            argv: [testPdf as string, "--no-hybrid"],
            env: {},
            cwd: createTempDir(),
            packageRoot: getPackageRoot(),
        });
        expect(result.exitCode).toBe(0);
        const receipt = JSON.parse(result.stdout);
        expect(receipt.success).toBe(true);
        expect(receipt.format).toBe("pdf");
        expect(receipt.engine).toBe("opendataloader");
        expect(existsSync(receipt.artifacts.markdown)).toBe(true);
        expect(existsSync(receipt.artifacts.json)).toBe(true);
        expect(result.stderr).toMatch(/format=pdf \| engine=opendataloader \| mode=native/);
    }, 60_000);
});
