#!/usr/bin/env node

import { runCli } from "./lib/app.js";

async function main(): Promise<void> {
    const result = await runCli({
        argv: process.argv.slice(2),
        stdin: process.stdin,
        cwd: process.cwd(),
        env: process.env,
        bridgeProgressWriter: (line) => {
            process.stderr.write(line);
        },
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
