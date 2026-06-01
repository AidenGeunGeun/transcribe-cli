---
name: transcribe-cli
description: Local PDF-to-markdown CLI built on opendataloader-pdf. Use when a user says "transcribe this paper", "convert this PDF to markdown", "turn PDF into markdown", "extract text/tables/equations from a PDF", "OCR this scanned PDF", or "read this thesis" and the input is a local file. Also converts CSV/TSV into markdown tables. Best for research papers, theses, lecture notes, LaTeX-heavy and scanned PDFs, and figure/table extraction. Local files only — not URLs.
---

# transcribe-cli

`transcribe-cli` turns a local **PDF** (or **CSV/TSV**) into markdown on stdout. PDFs run through
[opendataloader-pdf](https://github.com/opendataloader-project/opendataloader-pdf) (Apache-2.0,
fully local). Hybrid mode — scanned-page OCR, complex tables, and LaTeX formulas — is **on by default**.

## When to use this vs other tools

- **Local PDF → markdown (papers, theses, reports, slides exported to PDF):** `transcribe-cli`
- **Scanned/image-only PDF, complex tables, or LaTeX equations:** `transcribe-cli` (hybrid mode, the default)
- **Structured extraction with page numbers + bounding boxes (for citations/RAG):** `transcribe-cli --json`
- **A spreadsheet:** save it as CSV, then `transcribe-cli table.csv`
- **A Word or HWP document:** export it to PDF, then run that PDF
- **A downloadable remote PDF (e.g. `https://arxiv.org/pdf/...`), especially multi-page:** download it first (`curl -O <url>`), then run `transcribe-cli` on the saved file — this is **free and local**, whereas `firecrawl-cli` bills 1 credit per PDF page
- **Read a web page, or a remote PDF you can't download (gated):** `firecrawl-cli` — NOT `transcribe-cli`
- **Multi-result web search / research:** `exa-cli`
- **Inspect files already in the repo:** `read` / `grep` (NOT `transcribe-cli`)

This tool is for LOCAL files only. For a **downloadable** remote PDF, download it first and run it here
(free); reach for `firecrawl-cli` only for web pages or PDFs that can't be downloaded. For a quick read
of a small remote PDF, `firecrawl-cli` in one call is fine.

## Usage

```bash
transcribe-cli /path/to/paper.pdf                 # markdown on stdout (hybrid mode, default)
transcribe-cli /path/to/paper.pdf --no-hybrid     # native engine only, no backend (digital-text PDFs)
transcribe-cli /path/to/paper.pdf --json          # structured JSON (page numbers + bounding boxes)
transcribe-cli /path/to/table.csv                 # markdown table (deterministic)
transcribe-cli '{"input":"/path/to/paper.pdf"}'   # JSON request on argv
printf '%s' '{"input":"/path/to/paper.pdf","hybrid":false}' | transcribe-cli   # JSON on stdin
```

## Input patterns

| Pattern | Example | Best for |
| --- | --- | --- |
| Bare path | `transcribe-cli /tmp/paper.pdf` | Quick one-off use |
| JSON on argv | `transcribe-cli '{"input":"/tmp/p.pdf","json":true}'` | Agent workflows building requests |
| JSON on stdin | `printf '%s' '{"input":"/tmp/p.pdf"}' \| transcribe-cli` | Piped agent workflows |

JSON request fields: `input` (required string), `hybrid` (optional boolean, override the default),
`json` (optional boolean, structured output).

## Modes

| Mode | When | Needs | Notes |
| --- | --- | --- | --- |
| Hybrid (default) | Scanned pages, complex/borderless tables, LaTeX formulas, figure descriptions | Java + the Python backend installed | The CLI auto-starts the backend and keeps it warm across runs |
| Native (`--no-hybrid`) | Clean digital-text PDFs, fastest path | Java only | No backend, no model load; equations are not extracted as LaTeX |

The hybrid backend is a local process the CLI manages for you — there is no second terminal to babysit.
The first hybrid run downloads/loads models (can take a minute); later runs reuse the warm backend.

## Output contract

| Stream / artifact | What you get |
| --- | --- |
| stdout | Markdown (default) or JSON (`--json`) |
| stderr | A meter line: `format`, `mode`, `backend` (started/reused), `figures`, `elapsed`. On the first interactive run a one-time "starting backend" notice may precede it; piped runs get only the meter line. |
| `<name>.imgs/` | Extracted figures saved next to the input and referenced from the markdown |

## Supported formats

| Input | Handled by | Notes |
| --- | --- | --- |
| PDF | opendataloader-pdf | Text, tables, headings, reading order; + OCR/formulas/figure descriptions in hybrid mode |
| CSV / TSV | built-in deterministic parser | One markdown table; RFC 4180 quoting; ragged rows padded |

Anything else is rejected with a one-line hint (export Word/HWP to PDF; save spreadsheets as CSV).

## Flags

| Flag | Effect |
| --- | --- |
| `--no-hybrid` | Skip the AI backend; native Java engine only |
| `--json` | Emit structured JSON (page numbers + bounding boxes) instead of markdown |
| `--help`, `-h` | Show help |
| `--version`, `-v` | Show version |

## Failure modes to recognize

| Message | Meaning | What to tell the user |
| --- | --- | --- |
| `hybrid mode needs the backend installed` | The Python backend is not set up | Run `scripts/install.sh --with-hybrid`, or rerun with `--no-hybrid` |
| `the hybrid backend did not become ready` | Backend start timed out | Check the log path in the message, or use `--no-hybrid` |
| `Java is required but was not found` | No JDK on PATH | Install JDK 11+ (e.g. from Adoptium) |
| `the PDF appears to be encrypted` | Password-protected PDF | Decrypt first: `qpdf --decrypt in.pdf out.pdf` |
| `unsupported format - ...` | Input is not PDF/CSV | Follow the conversion hint in the message |

## Best practices

- Prefer bare-path mode for simple runs; JSON mode when another agent builds the request.
- Use `--no-hybrid` when you know the PDF is clean digital text and want speed.
- Use `--json` when you need element coordinates (e.g. citing the exact page/box a chunk came from).
- For setup, architecture, and troubleshooting, see `AGENTS.md` in this repo.
