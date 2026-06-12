---
name: transcribe-cli
description: Agent-first local document parser - one file in, one JSON receipt out. Use for "parse/transcribe/convert this document", extracting text/tables/equations from PDF, HWP, HWPX, HWPML, DOCX, XLS, XLSX, or CSV/TSV. Korean office (HWP/Hancom) and Word/Excel files are first-class. Writes markdown + JSON artifacts to disk and returns a small receipt; never dumps content into context. Local files only - not URLs (use firecrawl-cli).
---

# transcribe-cli

**One file in, one JSON receipt out.** Give `transcribe-cli` a file path. It detects the format,
routes it to the right engine internally, writes a **markdown rendering** and a **structured JSON
rendering** to a per-run output directory, and prints a small JSON **receipt** on stdout pointing at
those artifacts. Document content is never printed to stdout — your context stays clean. Read the
artifact files only if and when you actually need the content.

There is nothing to configure: no engine choice, no OCR toggle, no output-mode flag.

## The whole workflow

```bash
transcribe-cli /path/to/anything.hwp
```

```json
{
  "success": true,
  "format": "hwp",
  "engine": "kordoc",
  "status": "ok",
  "input": "/path/to/anything.hwp",
  "outputDir": "/tmp/transcribe-cli-anything-Ab12Cd",
  "artifacts": {
    "markdown": "/tmp/transcribe-cli-anything-Ab12Cd/anything.md",
    "json": "/tmp/transcribe-cli-anything-Ab12Cd/anything.json",
    "images": "/tmp/transcribe-cli-anything-Ab12Cd/anything.imgs"
  },
  "metadata": { "title": "...", "pageCount": 3 },
  "warnings": [],
  "elapsedMs": 94
}
```

Then read `artifacts.markdown` (human-readable content) or `artifacts.json` (block structure,
engine-specific detail like PDF bounding boxes or HWP block trees) as needed. `artifacts.images`
is present when figures were extracted; the markdown links to them.

Alternative call shapes (same contract): `transcribe-cli '{"input":"/path/file.docx"}'` or piped
JSON on stdin. `input` is the only meaningful processing field.

## Supported formats (auto-detected by content, never by you)

| Input | Engine (internal) | Notes |
| --- | --- | --- |
| PDF | opendataloader | OCR for scanned pages, complex tables, LaTeX formulas, figures (hybrid backend, auto-managed) |
| HWP, HWPX, HWPML | kordoc | Hancom/Korean office documents, native — no export-to-PDF step needed |
| DOCX, XLS, XLSX | kordoc | Word and Excel, parsed directly |
| CSV, TSV | built-in | Deterministic markdown table |

Anything else fails with a structured error naming what is supported (PowerPoint and legacy `.doc`
get a one-line conversion hint).

## Reading the receipt

- `status: "ok"` — full-fidelity parse. `status: "degraded"` — the parse succeeded but content is
  partial or low-fidelity (e.g. image-based document without OCR, recovered/corrupt sections,
  truncated tables); check `warnings` for why, and treat the artifact with suspicion.
- `metadata` — whatever the engine exposes (title, author, pageCount, rows...). May be sparse;
  always an object.
- `warnings` — non-fatal parse notes (`{ code, message, page? }`).

## Failures (exit code != 0)

stdout still carries a JSON receipt — branch on `error.code`, no message parsing needed:

```json
{ "success": false, "error": { "code": "UNSUPPORTED_FORMAT", "message": "..." } }
```

| `error.code` | Meaning |
| --- | --- |
| `UNSUPPORTED_FORMAT` | Format not in the supported set; message names what is |
| `FILE_NOT_FOUND` | Input path does not exist |
| `PARSE_FAILED` | Recognized format, but the engine could not parse it |
| `ENCRYPTED_DOCUMENT` | Password/DRM protected; decrypt first (`qpdf --decrypt` for PDF) |
| `INVALID_INPUT` | Bad invocation (empty input, unknown flag, malformed JSON) |
| `URL_INPUT` | URLs are not fetched; download first, then run the local path |
| `EMPTY_INPUT` | A CSV/TSV with no rows to convert |
| `JAVA_MISSING` | PDF path needs a JDK 11+ on PATH |
| `BACKEND_NOT_INSTALLED` / `BACKEND_START_FAILED` / `BACKEND_START_TIMEOUT` / `BACKEND_UNREACHABLE` | PDF hybrid backend problems (install with `--with-hybrid`, check the log named in the message, or retry with `--no-hybrid`) |

## When to use this vs other tools

- **Any local document (PDF, HWP/HWPX/HWPML, DOCX, XLS/XLSX, CSV/TSV):** `transcribe-cli` — one call, no preprocessing.
- **A downloadable remote PDF (e.g. arXiv):** `curl -O` it first, then `transcribe-cli` — free and local; `firecrawl-cli` bills per page.
- **Web pages, or remote PDFs you can't download:** `firecrawl-cli`.
- **Multi-result web search:** `exa-cli`.
- **Files already in the repo:** `read` / `grep`, not this tool.

## Notes

- The output directory is a per-run temp dir; it persists after the run but is not a permanent
  store — copy artifacts elsewhere if they must survive.
- stderr carries one informational meter line (`format=... | engine=... | elapsed=...`); stdout is
  the machine contract.
- PDF only: the first hybrid run may take a minute to start the local AI backend (it stays warm
  for later runs). `--no-hybrid` exists as a non-default escape hatch to skip it — not needed in
  the normal workflow.
- Setup/architecture/troubleshooting: `AGENTS.md` in the package.
