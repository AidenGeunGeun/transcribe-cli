# AGENTS.md - transcribe-cli

## Overview

`transcribe-cli` turns supported local documents into markdown on stdout.

- Deterministic paths handle `DOCX`, `XLSX`, `HWP`, and `HWPX`.
- `PDF` and document images use one OCR path only: `TypeScript -> Python bridge -> glmocr SDK -> oMLX`.
- Verification markers stay in-band as HTML comments so suspicious OCR is visible instead of silently hidden.
- `--verify` can retry flagged OCR-backed regions through OpenRouter `google/gemini-2.5-pro`.
- Local files only. URL input is not part of the shipped tool surface.

## Setup

From the monorepo root:

```bash
npm install
npm run build --workspace=packages/transcribe-cli
```

Install `pandoc` once for DOCX support:

```bash
brew install pandoc
```

HWP and HWPX notes:

- `kordoc` comes from the workspace `npm install`; there is no separate `kordoc` CLI setup step.
- `kordoc` depends on Paddle-backed document parsing under the hood, so the first HWP/HWPX run on a fresh machine can be slower while those assets initialize.
- If HWP/HWPX suddenly starts failing after a clean checkout, rerun `npm install` in the monorepo root before chasing `transcribe-cli` itself.

Create the package-local Python environment exactly once:

```bash
cd packages/transcribe-cli
uv venv --python 3.12 --seed .venv
source .venv/bin/activate
uv pip install "glmocr[selfhosted]"
```

oMLX prerequisites:

- oMLX running at `http://localhost:8000`
- `GLM-OCR-bf16` downloaded under `~/.omlx/models/`
- `~/.omlx/settings.json` present with `auth.api_key`

Install the user-facing symlinks:

```bash
packages/transcribe-cli/scripts/install.sh
```

That links:

- `~/.local/bin/transcribe-cli`
- `~/.config/oco/skills/transcribe-cli/SKILL.md`

`config.jsonc` keeps the checked-in defaults for the local OCR path and the optional remote verification path.

`OPENROUTER_API_KEY` is required only when `--verify` finds at least one flagged OCR-backed region that needs the remote retry path.

## Commands

```bash
npm run build --workspace=packages/transcribe-cli
npm run typecheck --workspace=packages/transcribe-cli
npm test --workspace=packages/transcribe-cli
transcribe-cli /tmp/transcribe-tests/attention.pdf
transcribe-cli --verify /tmp/transcribe-tests/attention.pdf
transcribe-cli /tmp/omlx-test.png
```

## Architecture

```text
1. Detect
   cli.ts -> lib/app.ts -> format detection, input parsing, config loading

2. Extract
   DOCX -> pandoc
   XLSX -> SheetJS
   HWP/HWPX -> kordoc
   PDF/image -> python/glmocr_bridge.py -> glmocr SDK -> oMLX

3. Verify locally
   Formula compile checks, pipe-table structure checks, suspicious-text heuristics

4. Retry flagged OCR regions when requested
   --verify -> OpenRouter google/gemini-2.5-pro

5. Assemble and report
   PDF page stitching, visible HTML markers, stderr meter lines
```

There is one ML path for OCR and one optional remote second-opinion path for flagged regions. The TypeScript side orchestrates and verifies; it does not reimplement layout detection or OCR prompting.

## Supported Format Matrix

| Format | Path | Model used | Notes |
| --- | --- | --- | --- |
| PDF | Python bridge -> glmocr SDK -> oMLX | Yes | Cross-page assembly, verification markers, optional remote retry |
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
- PDFs and document-image runs can emit `imgs/...` figure references inside the markdown.
- stderr carries bridge progress for PDFs plus final meter lines like `format=pdf`, flag counts, merge counts, elapsed time, and optional remote verification totals.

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

## Testing

- `vitest` covers config parsing, format detection, deterministic format handlers, verification rules, PDF assembly heuristics, direct CLI behavior, real-process acceptance coverage, and real oMLX integration checks.
- The real PDF integration path uses `/tmp/transcribe-tests/attention.pdf` by default. Override with `TRANSCRIBE_OMLX_PDF=/path/to/file.pdf` if needed.
- The real image integration path uses `/tmp/omlx-test.png` by default. Override with `TRANSCRIBE_OMLX_IMAGE=/path/to/file.png` if needed.
- Acceptance tests skip the live oMLX scenarios when the fixture is missing or oMLX is down, but format and error rejections still run.

## Troubleshooting

- **False-positive formula marker**
  - Symptom: the markdown says `formula did not compile`, but the LaTeX is valid in a fuller TeX environment.
  - Cause: KaTeX is the syntax gate, and KaTeX supports only part of the wider LaTeX ecosystem.

- **Encrypted PDF**
  - Symptom: the run exits 1 immediately.
  - Message points to `qpdf --decrypt input.pdf output.pdf`.

- **Zero-page or corrupt PDF**
  - Symptom: the run exits 1 before OCR starts.
  - Cause: there is no usable page content to hand to glmocr.

- **oMLX unreachable**
  - Symptom: PDF or image runs exit 1 with an `oMLX is unreachable` message.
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
  - Symptom: PDF or image runs exit 1 before OCR starts.
  - Fix:

    ```bash
    cd packages/transcribe-cli
    uv venv --python 3.12 --seed .venv
    source .venv/bin/activate
    uv pip install "glmocr[selfhosted]"
    ```

- **Mixed-language or code-heavy documents**
  - Symptom: a paragraph gets a `suspicious text region` marker even though the content is real.
  - Cause: the repetition and language-drift checks are heuristics, not language understanding.

- **Two-column PDFs**
  - Symptom: a page break disappears where you expected it to stay.
  - Cause: the assembly pass only sees linear markdown order, not the original visual column structure.

## Known Maintenance Risks

**`glmocr` SDK internal-API dependency.** To get per-page progress emission on stderr and partial-results-on-page-failure recovery, the bridge still reaches into private `glmocr` internals. The public `parse()` path remains the main happy-path OCR route, but the progress and partial-recovery hooks depend on upstream internals staying stable.

**What can break:** if Z.ai renames or removes those internals, two things may regress first: per-page progress may go silent, and a mid-document PDF failure may abort the whole run instead of emitting a page comment and continuing.

**What to do when upgrading `glmocr[selfhosted]`:**
1. Run `npm test --workspace=packages/transcribe-cli`.
2. Manually run the CLI against `/tmp/transcribe-tests/attention.pdf` and confirm per-page progress still appears.
3. Confirm the bridge still emits a `json-result-path` line on stderr and that `--verify` can still crop flagged regions.
4. If Z.ai exposes a public progress or metadata hook later, migrate off the private internals.

## Code Style

- TypeScript strict mode, ESM, Node16 module resolution.
- Use 4-space indentation and semicolons.
- Use named exports only.
- Keep runtime errors user-facing and single-line. No stack traces.
