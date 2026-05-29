import { spawn } from "node:child_process";
import { existsSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TranscribeError } from "./errors.js";
import type { EngineConfig, HybridServerEnsureOptions, HybridServerStatus } from "./types.js";

const HEALTH_PROBE_TIMEOUT_MS = 2_000;
const HEALTH_POLL_INTERVAL_MS = 750;
const HYBRID_BIN_NAME = "opendataloader-pdf-hybrid";

export function buildHybridUrl(engine: EngineConfig): string {
    return `http://${engine.host}:${engine.port}`;
}

/**
 * Resolve the hybrid backend executable in priority order:
 *  1. TRANSCRIBE_HYBRID_BIN override
 *  2. the package-local virtualenv (created by scripts/install.sh)
 *  3. bare command name, relying on PATH
 * Returns null only when an explicit/venv path is configured but absent.
 */
export function resolveHybridBinary(packageRoot: string, env: NodeJS.ProcessEnv): string | null {
    const override = env.TRANSCRIBE_HYBRID_BIN?.trim();
    if (override) {
        return existsSync(override) ? override : null;
    }

    const venvBin = join(packageRoot, ".venv", "bin", HYBRID_BIN_NAME);
    if (existsSync(venvBin)) {
        return venvBin;
    }

    return HYBRID_BIN_NAME;
}

export function buildHybridServerArgs(engine: EngineConfig): string[] {
    const args = ["--host", engine.host, "--port", String(engine.port)];
    // Enrichments are OFF in the backend by default; enable the ones we promise so hybrid mode
    // actually returns LaTeX formulas (and, when asked, figure descriptions).
    if (engine.enrichFormula) {
        args.push("--enrich-formula");
    }
    if (engine.enrichPictureDescription) {
        args.push("--enrich-picture-description");
    }
    // The backend already OCRs scanned/image pages; --force-ocr forces it on every page too.
    if (engine.forceOcr) {
        args.push("--force-ocr");
    }
    if (engine.ocrLang) {
        args.push("--ocr-lang", engine.ocrLang);
    }
    // Pin the accelerator. The backend's own "auto" picks MPS on Apple Silicon, which measured
    // slower than CPU for typical documents; "cpu" is the shipped default.
    if (engine.device) {
        args.push("--device", engine.device);
    }
    return args;
}

export async function checkHealth(url: string, timeoutMs = HEALTH_PROBE_TIMEOUT_MS): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(`${url}/health`, { signal: controller.signal });
        return response.ok;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

export async function ensureHybridServer(options: HybridServerEnsureOptions): Promise<HybridServerStatus> {
    const url = buildHybridUrl(options.engine);

    if (await checkHealth(url)) {
        return { url, state: "reused" };
    }

    const binary = resolveHybridBinary(options.packageRoot, options.env);
    if (binary === null) {
        throw buildNotInstalledError();
    }

    options.progressWriter?.("transcribe-cli: starting hybrid backend (first run downloads/loads models, this can take a minute)...\n");

    const logPath = join(tmpdir(), "transcribe-cli-hybrid.log");
    let logFd: number;
    try {
        logFd = openSync(logPath, "a");
    } catch {
        logFd = openSync("/dev/null", "a");
    }

    let child;
    try {
        child = spawn(binary, buildHybridServerArgs(options.engine), {
            detached: true,
            stdio: ["ignore", logFd, logFd],
            env: options.env as NodeJS.ProcessEnv,
        });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            throw buildNotInstalledError();
        }
        throw new TranscribeError("BACKEND_START_FAILED", `transcribe-cli: could not start the hybrid backend: ${(error as Error).message}`);
    }

    let spawnFailure: NodeJS.ErrnoException | null = null;
    child.on("error", (error) => {
        spawnFailure = error as NodeJS.ErrnoException;
    });
    child.unref();

    const deadline = Date.now() + options.engine.startupTimeoutMs;
    while (Date.now() < deadline) {
        // Cast at read defeats control-flow narrowing, since the assignment happens in a callback.
        const failure = spawnFailure as NodeJS.ErrnoException | null;
        if (failure) {
            if (failure.code === "ENOENT") {
                throw buildNotInstalledError();
            }
            throw new TranscribeError("BACKEND_START_FAILED", `transcribe-cli: the hybrid backend failed to start: ${failure.message}`);
        }
        await delay(HEALTH_POLL_INTERVAL_MS);
        if (await checkHealth(url)) {
            return { url, state: "started" };
        }
    }

    throw new TranscribeError(
        "BACKEND_START_TIMEOUT",
        `transcribe-cli: the hybrid backend did not become ready within ${Math.round(options.engine.startupTimeoutMs / 1000)}s. Check ${logPath}, or rerun with --no-hybrid.`,
    );
}

function buildNotInstalledError(): TranscribeError {
    return new TranscribeError(
        "BACKEND_NOT_INSTALLED",
        "transcribe-cli: hybrid mode needs the backend installed. Run scripts/install.sh --with-hybrid to set it up, or rerun with --no-hybrid for digital-text PDFs.",
    );
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
