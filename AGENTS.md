# AGENTS.md - transcribe-cli

## Overview

`transcribe-cli` turns a local PDF (or CSV/TSV) into markdown on stdout.

- PDFs are converted by [opendataloader-pdf](https://github.com/opendataloader-project/opendataloader-pdf)
  (Apache-2.0), a local Java engine wrapped by the `@opendataloader/pdf` npm package (the JAR is bundled).
- Hybrid mode (default) routes pages through a local Python AI backend (docling + EasyOCR) for
  scanned-page OCR, complex tables, LaTeX formulas, and figure descriptions. The CLI starts and reuses
  that backend automatically.
- Native mode (`--no-hybrid`) uses only the Java engine: fast, no backend, but no LaTeX formula extraction.
- CSV/TSV is handled by a dependency-free, deterministic parser.
- Local files only. URL input is rejected.

## Setup

From the repo root:

```bash
npm install
npm run build
```

Java 11+ must be on PATH (`java -version`). The conversion engine is a bundled JAR; native mode needs
nothing else.

Hybrid mode backend (optional, heavy — pulls docling + EasyOCR + models):

```bash
scripts/install.sh --with-hybrid
# equivalently:
uv venv --python 3.12 --seed .venv
source .venv/bin/activate
uv pip install "opendataloader-pdf[hybrid]"
```

The CLI finds the backend executable in this order: `TRANSCRIBE_HYBRID_BIN`, then the package-local
`.venv/bin/opendataloader-pdf-hybrid`, then `opendataloader-pdf-hybrid` on PATH.

Install the user-facing symlinks (CLI + skill into every detected harness):

```bash
scripts/install.sh
```

`config.jsonc` holds the shipped defaults (engine mode, backend host/port/timeouts, image output).
`TRANSCRIBE_CONFIG_PATH` overrides the config location.

## Commands

```bash
npm run build
npm run typecheck
npm test
transcribe-cli /path/to/paper.pdf
transcribe-cli /path/to/paper.pdf --no-hybrid
transcribe-cli /path/to/paper.pdf --json
transcribe-cli /path/to/table.csv
```

## Architecture

```text
cli.ts -> lib/app.ts (runCli orchestration)
  1. Parse argv / JSON request (bare path, JSON argv, JSON stdin)
  2. Detect format (lib/format-detect.ts): PDF by magic bytes, CSV/TSV by extension
  3. Dispatch:
       PDF  -> lib/hybrid-server.ts (ensure backend up, unless --no-hybrid / engine.hybrid=off)
            -> lib/pdf.ts (wrap @opendataloader/pdf convert())
       CSV  -> lib/csv.ts (deterministic markdown table)
  4. Emit markdown/JSON on stdout, a meter line on stderr (lib/meter.ts)
```

Key contracts:

- `runCli` returns `{ exitCode, stdout, stderr }`. The entrypoint writes them to the real streams.
- Markdown uses the engine's `--to-stdout`. **JSON does not support `--to-stdout`** (returns empty),
  so JSON conversions write to a temp dir and the `.json` file is read back. See `lib/pdf.ts`.
- Test seams: `runCli` accepts `convertPdf` and `ensureHybridServer` so orchestration is testable
  without Java or the Python backend.

## Hybrid backend lifecycle

- `ensureHybridServer` health-checks `GET http://host:port/health`. If healthy, it is reused.
- Otherwise the backend is spawned detached with enrichment flags (`opendataloader-pdf-hybrid --host H
  --port P --enrich-formula [--enrich-picture-description] [--force-ocr] [--ocr-lang ...]`), its output
  goes to `$TMPDIR/transcribe-cli-hybrid.log`, and the CLI polls `/health` until ready or
  `engine.startupTimeoutMs` elapses.
- The backend is left running on purpose, so subsequent runs reuse a warm process.
- Missing backend -> a clear "install it (--with-hybrid) or use --no-hybrid" error.
- **Reuse caveat:** a healthy backend is reused as-is; its capabilities are not re-checked against the
  current config. Since this CLI is the only thing that starts the backend (always with the same flags),
  that is safe in practice. If you change `enrichFormula`/`forceOcr`/`ocrLang`, stop the running backend
  (it logs its PID/port) so the next run starts a fresh one with the new flags.
- The startup notice ("starting hybrid backend...") is written to stderr only when stderr is a TTY, so
  piped/machine consumers see just the final meter line.

## Config (config.jsonc)

```jsonc
{
  "engine": {
    "hybrid": "docling-fast",   // "off" disables the backend entirely
    "hybridMode": "full",       // "full" sends all pages to the backend (needed for enrichment); "auto" is faster
    "host": "127.0.0.1",
    "port": 5002,
    "startupTimeoutMs": 180000,
    "requestTimeoutMs": 0,       // 0 = no per-conversion timeout
    "hybridFallback": false,
    "enrichFormula": true,            // start the backend with LaTeX formula extraction (off in the engine by default)
    "enrichPictureDescription": false,// AI figure/chart alt-text via a VLM (slower)
    "forceOcr": false,                // backend already OCRs scanned pages; force re-OCR even on text pages
    "ocrLang": "en",                  // optional OCR language hint, e.g. "ko,en"
    "device": "cpu"                   // accelerator: cpu | auto | mps | cuda | xpu
  },
  "images": { "output": "external", "format": "png" }
}
```

## Output contract

- stdout: markdown, or JSON with `--json`.
- stderr: one meter line, e.g. `format=pdf | mode=hybrid | backend=reused | figures=2 | elapsed=4.1s`.
- Figures: with `images.output=external`, written to `<input-dir>/<name>.imgs/` and linked in the markdown.

## Testing

- `vitest` covers format detection, CSV conversion, config parsing/validation, PDF option mapping,
  the hybrid-binary resolver, and full `runCli` orchestration via injected seams (no Java/Python needed).
- `test/pdf.integration.test.ts` runs a real native conversion when a PDF is available
  (`TRANSCRIBE_TEST_PDF`, or `/tmp/odl-pdf/samples/pdf/lorem.pdf`); it skips otherwise.

## Troubleshooting

- **Hybrid backend won't start** — confirm `scripts/install.sh --with-hybrid` ran; check
  `$TMPDIR/transcribe-cli-hybrid.log`; fall back with `--no-hybrid`.
- **Equations come out as plain text** — you are in native mode (or `hybridMode=auto`). Use hybrid mode
  with `hybridMode=full`.
- **Java not found** — install JDK 11+.
- **Encrypted PDF** — `qpdf --decrypt in.pdf out.pdf`, then retry.
- **Workspace note** — inside the `/tools` npm workspace, `@opendataloader/pdf` (and its JAR) hoist to the
  workspace-root `node_modules`. That is expected; Node resolves it at runtime.

## Device / accelerator

The backend's own `--device auto` picks MPS (the GPU) on Apple Silicon, but MPS measured slower than CPU
for typical PDFs (small docs markedly so; multi-page roughly a tie), and the OCR engine (EasyOCR) is
CPU-bound regardless. So `engine.device` defaults to `"cpu"`. Set it to `"auto"`/`"mps"`/`"cuda"` if a
specific machine benefits. The CLI passes `--device <device>` when starting the backend.

## Maintenance notes

- The npm package `@opendataloader/pdf` bundles the engine JAR; upgrading the dep upgrades the engine.
- After bumping `@opendataloader/pdf`, run `npm test` and a real conversion (native + hybrid) to confirm
  the option flags (`--to-stdout`, `--hybrid`, `--hybrid-mode`, `--image-*`) still behave the same.
- Hybrid backend deps (`docling[easyocr]`) are heavy; keep them opt-in via `--with-hybrid`.

## Code style

- TypeScript strict mode, ESM, Node16 module resolution.
- 4-space indentation, semicolons, named exports only.
- Keep runtime errors user-facing and single-line, prefixed `transcribe-cli:`. No stack traces.
