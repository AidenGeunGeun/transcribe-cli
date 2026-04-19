# AGENTS.md - transcribe-cli

## Overview

`transcribe-cli` turns supported local documents into markdown on stdout.

- Deterministic paths handle `DOCX`, `XLSX`, `HWP`, and `HWPX`.
- `PDF` inputs now use smart per-page routing: `TypeScript -> pdf-inspector -> native markdown for clean text pages, Python bridge -> glmocr SDK -> oMLX for scanned pages and math-dense text pages`.
- Document images still use one OCR path only: `TypeScript -> Python bridge -> glmocr SDK -> oMLX`.
- Verification markers stay in-band as HTML comments so suspicious OCR is visible instead of silently hidden.
- `--verify` can retry flagged OCR-backed regions through OpenRouter `google/gemini-2.5-pro`.
- Local files only. URL input is not part of the shipped tool surface.

## Setup

From the `transcribe-cli` repo root:

```bash
npm install
npm run build
```

Install `pandoc` once for DOCX support:

```bash
brew install pandoc
```

HWP and HWPX notes:

- `kordoc` comes from the local `npm install`; there is no separate `kordoc` CLI setup step.
- `kordoc` depends on Paddle-backed document parsing under the hood, so the first HWP/HWPX run on a fresh machine can be slower while those assets initialize.
- If HWP/HWPX suddenly starts failing after a clean checkout, rerun `npm install` in this repo before chasing `transcribe-cli` itself.

Create the package-local Python environment exactly once:

```bash
uv venv --python 3.12 --seed .venv
source .venv/bin/activate
uv pip install "glmocr[selfhosted]"
```

oMLX prerequisites for OCR-backed pages:

- oMLX running at `http://localhost:8000`
- `GLM-OCR-bf16` downloaded under `~/.omlx/models/`
- `~/.omlx/settings.json` present with `auth.api_key`

Install the user-facing symlinks:

```bash
scripts/install.sh
```

That links:

- `~/.local/bin/transcribe-cli`
- `~/.config/oco/skills/transcribe-cli/SKILL.md`

`config.jsonc` keeps the checked-in defaults for the local OCR path, PDF classification thresholds, and the optional remote verification path.

`OPENROUTER_API_KEY` is required only when `--verify` finds at least one flagged OCR-backed region that needs the remote retry path.

## Commands

```bash
npm run build
npm run typecheck
npm test
transcribe-cli /tmp/transcribe-tests/attention.pdf
transcribe-cli /tmp/transcribe-tests/attention-scanned.pdf
transcribe-cli --verify /tmp/transcribe-tests/attention.pdf
transcribe-cli /tmp/omlx-test.png
```

## Architecture

```text
1. Detect
   cli.ts -> lib/app.ts -> format detection, input parsing, config loading

2. Route and extract
   DOCX -> pandoc
   XLSX -> SheetJS
   HWP/HWPX -> kordoc
   PDF -> pdf-inspector classify -> native markdown for clean text pages
       -> glmocr bridge only for scanned pages, native-page fallbacks, and math-dense pages
   image -> python/glmocr_bridge.py -> glmocr SDK -> oMLX

3. Verify locally
   Formula compile checks, pipe-table structure checks, suspicious-text heuristics

4. Retry flagged OCR regions when requested
   --verify -> OpenRouter google/gemini-2.5-pro

5. Assemble and report
   PDF page stitching, visible HTML markers, stderr meter lines
```

The TypeScript side reads a PDF once, keeps the buffer for pdf-inspector, and sends only OCR-needed page numbers to the Python bridge.

## PDF Routing Notes

- `classify.enabled=true` keeps the smart router on.
- `classify.enabled=false` skips `pdf-inspector` routing entirely and forces full OCR for the whole PDF. The PDF meter still shows the OCR-only route with `classify-time=0ms`.
- `classify.math_density_threshold=0.55` is the Phase 6 default. It was calibrated against `attention.pdf` so math-heavy pages escalate back to OCR while a generated clean-prose PDF stays fully native.
- Missing `classify` config means use the shipped defaults.
- Native `pdf-inspector` pages do not produce figure crops or bbox metadata. OCR pages still do.

## Supported Format Matrix

| Format | Path | Model used | Notes |
| --- | --- | --- | --- |
| PDF | `TypeScript -> pdf-inspector` for native pages, `Python bridge -> glmocr SDK -> oMLX` for OCR pages | Only on OCR pages | Per-page routing, cross-page assembly, verification markers, optional remote retry on OCR-backed regions |
| DOCX | `pandoc` | No | Deterministic markdown conversion |
| XLSX | SheetJS | No | Sheet-by-sheet markdown tables |
| HWP | `kordoc` | No | Deterministic conversion |
| HWPX | `kordoc` | No | Deterministic conversion |
| PNG | Python bridge -> glmocr SDK -> oMLX | Yes | Raw document image OCR |
| JPG / JPEG | Python bridge -> glmocr SDK -> oMLX | Yes | Raw document image OCR |
| TIFF / TIF | Python bridge -> glmocr SDK -> oMLX | Yes | Raw document image OCR |
| BMP | Python bridge -> glmocr SDK -> oMLX | Yes | Raw document image OCR |
| WebP | Python bridge -> glmocr SDK -> oMLX | Yes | Raw document image OCR |
| GIF | Rejected | No | Animated formats are not document inputs |

## Output Contract

- Markdown goes to stdout.
- PDFs and document-image runs can emit `imgs/...` figure references inside the markdown when OCR handled those regions.
- stderr carries bridge progress for OCR-backed PDF pages plus final meter lines like `format=pdf`, flag counts, merge counts, elapsed time, `pdf-type`, `classify-time`, `native-pages`, `ocr-pages`, `math-escalated-pages`, and optional remote verification totals.

## Verification Behavior

- **Formula check**
  - Every `$...$` and `$$...$$` formula is run through KaTeX with `throwOnError: true`.
  - Failures get `<!-- transcribe-cli: formula did not compile: ... -->` immediately before the formula.
  - Known false-positive class: valid LaTeX that depends on unsupported KaTeX macros such as `\boldsymbol`, `\mathds`, and other package-specific commands.

- **Table check**
  - Pipe tables must have a header row, a separator row, and data rows with the same column count as the header.
  - Failures get `<!-- transcribe-cli: table failed structure check: ... -->` immediately before the table.
  - HTML tables from glmocr are preserved as-is.

- **Text drift check**
  - Long text regions are scanned for repetition loops and sudden script drift between Latin text and CJK or Cyrillic runs.
  - Failures get `<!-- transcribe-cli: suspicious text region: ... -->` before the region.
  - Known false-positive class: code blocks, references, transliterated names, and legitimate mixed-language documents.

## `--verify`

- `--verify` only targets flagged OCR-backed regions that still have bbox metadata from glmocr.
- Remote retries go to OpenRouter `google/gemini-2.5-pro` with one call per flagged region, capped by `remote.max_regions` (`50` by default).
- Each call times out after 30 seconds.
- Successful retries are visible in the markdown with a replacement comment.
- Failed retries stay visible with `<!-- transcribe-cli: region failed local and remote verification -->` plus both local and remote outputs when available.
- If a flagged region needs remote verification and `OPENROUTER_API_KEY` is unset, the CLI exits 1 with a clear key-setup message.
- Native `pdf-inspector` pages have no bbox metadata, so they are intentionally not candidates for remote retry.

## Testing

- `vitest` covers config parsing, format detection, deterministic format handlers, verification rules, PDF assembly heuristics, routing logic, direct CLI behavior, real-process acceptance coverage, and live integration checks.
- The real born-digital PDF integration path uses `/tmp/transcribe-tests/attention.pdf` by default. Override with `TRANSCRIBE_OMLX_PDF=/path/to/file.pdf` if needed.
- The real scanned PDF integration path uses `/tmp/transcribe-tests/attention-scanned.pdf` by default. Override with `TRANSCRIBE_OMLX_SCANNED_PDF=/path/to/file.pdf` if needed.
- The clean-prose calibration integration test generates its own text-only PDF fixture at runtime.
- The real image integration path uses `/tmp/omlx-test.png` by default. Override with `TRANSCRIBE_OMLX_IMAGE=/path/to/file.png` if needed.
- Acceptance tests skip the live oMLX scenarios when the fixture is missing or oMLX is down, but deterministic-format and error-path coverage still runs.

## Troubleshooting

- **pdf-inspector fast path skipped**
  - Symptom: stderr shows `pdf-inspector fast path failed, falling back to full OCR`.
  - Cause: classification or native extraction failed for the whole PDF, so the tool safely fell back to the older all-OCR path.

- **Math pages stayed native and formulas got flattened**
  - Symptom: equations look like plain reading-order text instead of attempted LaTeX.
  - Cause: the page did not clear the math-density threshold.
  - Fix: lower `classify.math_density_threshold` a little and rerun.

- **Too many prose pages escalated to OCR**
  - Symptom: a clean text PDF is slower than expected and stderr shows more `ocr-pages` than you expected.
  - Cause: the threshold is too aggressive for that document family.
  - Fix: raise `classify.math_density_threshold` a little and rerun.

- **Encrypted PDF**
  - Symptom: the run exits 1 immediately.
  - Message points to `qpdf --decrypt input.pdf output.pdf`.

- **Zero-page or corrupt PDF**
  - Symptom: the run exits 1 before OCR starts.
  - Cause: there is no usable page content to hand to glmocr.

- **oMLX unreachable**
  - Symptom: an OCR-backed PDF page or image run exits 1 with an `oMLX is unreachable` message.
  - Check: `lsof -i :8000`
  - Bounce the server:

    ```bash
    launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/ai.omlx.server.plist
    launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.omlx.server.plist
    ```

- **Model missing on oMLX**
  - Symptom: bridge runs exit 1 saying `GLM-OCR-bf16` is not available.
  - Fix: confirm the model exists under `~/.omlx/models/GLM-OCR-bf16/` and shows up in `http://localhost:8000/v1/models`.

- **Python bridge not set up**
  - Symptom: OCR-backed PDF pages or image runs exit 1 before OCR starts.
  - Fix:

    ```bash
    uv venv --python 3.12 --seed .venv
    source .venv/bin/activate
    uv pip install "glmocr[selfhosted]"
    ```

- **Mixed-language or code-heavy documents**
  - Symptom: a paragraph gets a `suspicious text region` marker even though the content is real.
  - Cause: the repetition and language-drift checks are heuristics, not language understanding.

- **Two-column PDFs**
  - Symptom: reading order still feels linearized or a page break disappears where you expected it to stay.
  - Cause: native extraction and assembly only see markdown order, not the original visual layout.

## Known Maintenance Risks

**`glmocr` SDK internal-API dependency.** To get per-page progress emission on stderr and partial-results-on-page-failure recovery, the bridge still reaches into private `glmocr` internals. The public `parse()` path remains the main happy-path OCR route, but the progress and partial-recovery hooks depend on upstream internals staying stable.

**Phase 6 review result.** The new page-subset routing was reviewed against that bridge surface area. It reuses the same private hooks (`page_loader` replacement plus `_current_state` progress tracking) and does **not** add any new private-internals dependency beyond what Phase 3 already carried.

**What can break:** if Z.ai renames or removes those internals, three things may regress first: per-page progress may go silent, subset OCR may fall back to the slower page-by-page rescue path more often, and a mid-document PDF failure may abort the whole run instead of emitting a page comment and continuing.

**What to do when upgrading `glmocr[selfhosted]`:**
1. Run `npm test`.
2. Manually run the CLI against `/tmp/transcribe-tests/attention.pdf` and confirm only the OCR-routed pages emit bridge progress.
3. Confirm the bridge still emits a `json-result-path` line on stderr and that `--verify` can still crop flagged regions.
4. If Z.ai exposes a public progress or metadata hook later, migrate off the private internals.

## Backlog

- **Verify the `--verify` remote retry leg end-to-end.** Phase 6 did not exercise the real OpenRouter call because `OPENROUTER_API_KEY` was absent from the test environment. The code path is intact and the flagged-region gate behaves correctly, but the actual Gemini 2.5 Pro retry has not been re-measured since Phase 4. When `OPENROUTER_API_KEY` is set, run `transcribe-cli --verify /tmp/transcribe-tests/attention.pdf` and confirm at least one flagged region either gets replaced or ends up with the `region failed local and remote verification` marker.
- **Add a hybrid `json-result-path` regression test.** The auditor noted that no dedicated test asserts the `json-result-path` stderr line, after a hybrid classify-plus-OCR run, points at the merged metadata file rather than the subset bridge file. Small regression guard worth adding.

## Code Style

- TypeScript strict mode, ESM, Node16 module resolution.
- Use 4-space indentation and semicolons.
- Use named exports only.
- Keep runtime errors user-facing and single-line. No stack traces.
