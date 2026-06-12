# AGENTS.md - transcribe-cli

## Overview

`transcribe-cli` is an **agent-first** document parser: one local file in, one JSON **receipt** out.
It detects the format itself, routes to the right engine internally, writes a markdown rendering and
a structured JSON rendering to a per-run output directory, and prints a small receipt on stdout that
points at those artifacts. Document content never goes to stdout.

Engines (the tool is a router/normalizer, not the author of the parsers):

- **PDF** → [opendataloader-pdf](https://github.com/opendataloader-project/opendataloader-pdf)
  (Apache-2.0), a local Java engine wrapped by the `@opendataloader/pdf` npm package (JAR bundled).
  Hybrid mode (default) routes pages through a local Python AI backend (docling + EasyOCR) for
  scanned-page OCR, complex tables, LaTeX formulas, and figure descriptions; the CLI starts and
  reuses that backend automatically. `--no-hybrid` is a non-default escape hatch (Java engine only).
- **HWP, HWPX, HWPML, DOCX, XLS, XLSX** → [kordoc](https://github.com/chrisryugj/kordoc) (MIT),
  pure JS — no Java/Python needed for these formats.
- **CSV/TSV** → a dependency-free, deterministic built-in parser.

Local files only. URL input is rejected.

## Setup

From the repo root:

```bash
npm install
npm run build
```

Java 11+ must be on PATH (`java -version`) for the PDF path only. kordoc formats and CSV need
nothing beyond Node.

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
transcribe-cli /path/to/report.hwp
transcribe-cli /path/to/sheet.xlsx
transcribe-cli /path/to/table.csv
transcribe-cli '{"input":"/path/to/file.docx"}'
```

## Architecture

```text
cli.ts -> lib/app.ts (runCli orchestration)
  1. Parse argv / JSON request (bare path, JSON argv, JSON stdin)
  2. Detect format (lib/format-detect.ts): magic bytes first; ZIP/OLE containers are
     disambiguated via kordoc's detectZipFormat/detectOle2Format (HWPX/XLSX/DOCX are all
     ZIPs; HWP 5.x and XLS are both OLE2); extension as fallback
  3. Create the per-run output dir (lib/receipt.ts): $TMPDIR/transcribe-cli-<stem>-XXXXXX
  4. Dispatch:
       PDF    -> lib/hybrid-server.ts (ensure backend up, unless --no-hybrid / engine.hybrid=off)
              -> lib/pdf.ts (one @opendataloader/pdf convert() run writes BOTH <stem>.md and
                 <stem>.json into the output dir; figures to <stem>.imgs/)
       kordoc -> lib/kordoc.ts (kordoc parse(); CLI writes <stem>.md + <stem>.json artifacts,
                 extracted images to <stem>.imgs/ with markdown links rewritten)
       CSV    -> lib/csv.ts (deterministic markdown table + records JSON)
  5. Emit the JSON receipt on stdout, a meter line on stderr (lib/meter.ts)
```

Key contracts:

- `runCli` returns `{ exitCode, stdout, stderr }`. The entrypoint writes them to the real streams.
- **stdout is always a JSON receipt** (success or failure), shaped identically across engines:
  `{ success, format, engine, status, input, outputDir, artifacts, metadata, warnings, elapsedMs }`.
  Failure: `{ success: false, error: { code, message } }` + nonzero exit. Engine-specific richness
  (PDF bounding boxes, kordoc block trees) lives in the written `<stem>.json` artifact, never in
  top-level receipt fields.
- `status: "degraded"` (kordoc paths) signals a successful but partial/low-fidelity parse:
  image-based document, empty markdown, or content-loss warnings
  (see `DEGRADED_WARNING_CODES` in `lib/kordoc.ts`).
- Error codes are stable, one class per code: `UNSUPPORTED_FORMAT`, `FILE_NOT_FOUND`,
  `PARSE_FAILED` (recognized format the engine could not parse — including kordoc's own
  unsupported/corrupt verdicts after routing), `ENCRYPTED_DOCUMENT`, `INVALID_INPUT`,
  `URL_INPUT`, `EMPTY_INPUT` (empty CSV), `JAVA_MISSING`, and the PDF backend codes
  `BACKEND_NOT_INSTALLED` / `BACKEND_START_FAILED` / `BACKEND_START_TIMEOUT` /
  `BACKEND_UNREACHABLE`.
- Test seams: `runCli` accepts `convertPdf`, `convertKordoc`, and `ensureHybridServer` so
  orchestration is testable without Java, the Python backend, or real documents.

## Hybrid backend lifecycle (PDF path only)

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

- stdout: one JSON receipt (success or failure). Never document content.
- stderr: one meter line, e.g. `format=pdf | engine=opendataloader | mode=hybrid | backend=reused | figures=2 | elapsed=4.1s`.
- Artifacts: `<outputDir>/<stem>.md`, `<outputDir>/<stem>.json`, and (when figures/images exist)
  `<outputDir>/<stem>.imgs/`, referenced from the receipt and linked from the markdown. The output
  dir persists after the run (it is a temp dir; nothing cleans it eagerly).

## Testing

- `vitest` covers format detection (incl. ZIP/OLE container routing), CSV conversion, config
  parsing/validation, PDF option mapping, the kordoc adapter mapping (success/degraded/error codes,
  via a mocked engine), the hybrid-binary resolver, and full `runCli` orchestration via injected
  seams (no Java/Python/real documents needed) — receipt shape, artifact writing, failure receipts.
- `test/pdf.integration.test.ts` runs a real native conversion when a PDF is available
  (`TRANSCRIBE_TEST_PDF`, or `/tmp/odl-pdf/samples/pdf/lorem.pdf`); it skips otherwise.

## Known format-quality notes (smoke-tested on real documents)

- HWP/HWPX: strong — text, merged/rowspan tables (HTML tables where spans require it), images
  extracted and linked. HWP 3.x routes via content signature.
- DOCX: text, tables, Korean content, core metadata, and real Word heading styles (Heading 1/2/3
  → `#`/`##`/`###`) are all correct (verified with a heading-styled probe doc). Note: a paragraph
  only becomes a markdown heading if the source applied a real heading style — `python-docx`-style
  generated docs that use no heading styles correctly render as plain paragraphs.
- XLS/XLSX: sheets render as `## <sheet name>` + markdown table; XLSX exposes rich doc metadata.
- HWPML (.hml): paragraphs/text parse. Metadata surfacing is unverified against a real-world `.hml`
  (only a constructed sample was available); do not assume a gap without a genuine repro.
- kordoc does no OCR/LaTeX for office/HWP formats; image-based documents come back `degraded`.
  PDF keeps OCR/formula strengths via opendataloader hybrid.

## Troubleshooting

- **Hybrid backend won't start** — confirm `scripts/install.sh --with-hybrid` ran; check
  `$TMPDIR/transcribe-cli-hybrid.log`; fall back with `--no-hybrid`.
- **Equations come out as plain text** — you are in native mode (or `hybridMode=auto`). Use hybrid mode
  with `hybridMode=full`. (PDF only; kordoc formats have no formula OCR.)
- **Java not found** — install JDK 11+ (PDF path only).
- **Encrypted/DRM document** — PDFs: `qpdf --decrypt in.pdf out.pdf`, then retry. HWP/office DRM is
  rejected with `ENCRYPTED_DOCUMENT`.
- **Workspace note** — inside the `/tools` npm workspace, `@opendataloader/pdf` (and its JAR) and
  `kordoc` hoist to the workspace-root `node_modules`. That is expected; Node resolves them at runtime.

## Device / accelerator

The backend's own `--device auto` picks MPS (the GPU) on Apple Silicon, but MPS measured slower than CPU
for typical PDFs (small docs markedly so; multi-page roughly a tie), and the OCR engine (EasyOCR) is
CPU-bound regardless. So `engine.device` defaults to `"cpu"`. Set it to `"auto"`/`"mps"`/`"cuda"` if a
specific machine benefits. The CLI passes `--device <device>` when starting the backend.

## Maintenance notes

- The npm package `@opendataloader/pdf` bundles the engine JAR; upgrading the dep upgrades the engine.
- After bumping `@opendataloader/pdf`, run `npm test` and a real conversion (native + hybrid) to confirm
  the option flags (`--format`, `--output-dir`, `--hybrid`, `--hybrid-mode`, `--image-*`) still behave
  the same — the PDF path relies on one run emitting both `markdown` and `json` into `--output-dir`.
- After bumping `kordoc`, re-run the unit suite and spot-check one real HWP/HWPX/DOCX/XLSX file each;
  verify `parse`/`detectZipFormat`/`detectOle2Format` signatures and the `ParseResult` shape.
- Hybrid backend deps (`docling[easyocr]`) are heavy; keep them opt-in via `--with-hybrid`.

## Code style

- TypeScript strict mode, ESM, Node16 module resolution.
- 4-space indentation, semicolons, named exports only.
- Keep runtime errors user-facing and single-line, prefixed `transcribe-cli:`. No stack traces.
