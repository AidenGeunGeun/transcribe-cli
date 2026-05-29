#!/usr/bin/env node

import { runCli } from "./lib/app.js";

async function main(): Promise<void> {
    // Only surface live "starting backend..." notices on an interactive terminal, so piped
    // consumers keep a clean stderr (just the final meter line, or a single error line).
    const progressWriter = process.stderr.isTTY
        ? (line: string): void => {
            process.stderr.write(line);
        }
        : undefined;

    const result = await runCli({
        argv: process.argv.slice(2),
        stdin: process.stdin,
        cwd: process.cwd(),
        env: process.env,
        progressWriter,
    });

    if (result.stdout.length > 0) {
        process.stdout.write(result.stdout);
    }
    if (result.stderr.length > 0) {
        process.stderr.write(result.stderr);
    }

    process.exitCode = result.exitCode;
}

void main();
