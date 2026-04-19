---
name: transcribe-cli
description: Local document-to-markdown OCR/transcription CLI for PDFs, DOCX, XLSX, HWP, HWPX, and document images (PNG, JPEG/JPG, BMP, WebP, TIFF/TIF). Use when a user says "transcribe this paper", "convert this PDF to markdown", "turn PDF into markdown", "OCR this document", "extract text from image", or "read this thesis" and the input is a local file rather than a URL. Good for research papers, theses, lecture notes, LaTeX-heavy PDFs, and figure extraction.
---

# transcribe-cli

`transcribe-cli` turns local documents into markdown. It keeps deterministic formats on deterministic paths, routes PDF pages between `pdf-inspector` and local GLM-OCR as needed, and leaves visible verification markers when OCR output looks suspicious.

## When to Use This vs Other Tools

- **Need a local file turned into markdown:** `transcribe-cli`
- **Need OCR on a local paper, thesis, scan, or screenshot:** `transcribe-cli`
- **Need LaTeX formulas, tables, and figure extraction from a local PDF:** `transcribe-cli`
- **Need to search the web or read a URL:** `exa-cli` or `webfetch` (NOT `transcribe-cli`)
- **Need to inspect files already inside the repo:** `read`, `grep`, or `code-intel` (NOT `transcribe-cli`)

This tool is for LOCAL files only. If the input is a URL, use a web tool first or download the file and then run `transcribe-cli` on the saved path.

## Usage

Pass a bare path, a JSON object on argv, or JSON via stdin:

```bash
transcribe-cli /path/to/paper.pdf
transcribe-cli /path/to/paper.pdf --verify
transcribe-cli '{"input":"/path/to/report.docx"}'
printf '%s' '{"input":"/path/to/scan.png"}' | transcribe-cli
```

## Input Patterns

| Pattern | Example | Best for |
| --- | --- | --- |
| Bare path | `transcribe-cli /tmp/paper.pdf` | Quick one-off use |
| JSON on argv | `transcribe-cli '{"input":"/tmp/notes.hwpx"}'` | Agent workflows that already build JSON |
| JSON on stdin | `printf '%s' '{"input":"/tmp/table.xlsx"}' | transcribe-cli` | Piped agent workflows |
| Remote retry | `transcribe-cli /tmp/paper.pdf --verify` | Only when flagged OCR regions need a second opinion |

## Output Contract

| Stream / artifact | What you get |
| --- | --- |
| stdout | Final markdown |
| stderr | Final meter line with format, flags, merge counts, elapsed time, PDF routing fields, and optional remote-verify totals |
| `imgs/` sidecar references | Figure/image links inside the markdown when GLM-OCR extracts images |

Verification markers stay in-band as HTML comments, for example:

- `<!-- transcribe-cli: formula did not compile: ... -->`
- `<!-- transcribe-cli: table failed structure check: ... -->`
- `<!-- transcribe-cli: suspicious text region: ... -->`

## Supported Formats

| Format | Handled by | Model used | Notes |
| --- | --- | --- | --- |
| PDF | `pdf-inspector` for native pages, Python bridge -> glmocr SDK -> oMLX for OCR pages | Only on OCR pages | Best fit for papers, theses, lecture notes, formulas, and figures |
| DOCX | `pandoc` | No | Deterministic conversion |
| XLSX | SheetJS | No | Markdown table output by sheet |
| HWP | `kordoc` | No | Deterministic conversion |
| HWPX | `kordoc` | No | Deterministic conversion |
| PNG | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for local document images |
| JPG / JPEG | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for local document images |
| BMP | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for local document images |
| WebP | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for local document images |
| TIFF / TIF | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for local document images |
| GIF | Rejected | No | Animated formats are not document inputs |

## `--verify`

Use `--verify` when the local OCR pass leaves visible verification markers and the user wants a remote second opinion for only those flagged regions.

| Detail | Value |
| --- | --- |
| Remote provider | OpenRouter |
| Default model | `google/gemini-3.1-flash-lite-preview` |
| Key required | `OPENROUTER_API_KEY` |
| Cost caveat | Adds network latency and paid remote calls |

Do NOT use `--verify` by default. It is a targeted cleanup path, not the main transcription path.

## Failure Modes To Recognize

| Failure | What it means | What to tell the user |
| --- | --- | --- |
| `oMLX is unreachable` | The local OCR server is down or not reachable | Start or restart oMLX, then retry |
| `model ... is not available on oMLX` | The GLM-OCR model is not loaded | Download/load `GLM-OCR-bf16` in oMLX, then retry |
| `Python bridge is not set up` | The package-local `.venv` or bridge deps are missing | Run the venv setup from `AGENTS.md` |
| `the PDF is encrypted` | The PDF needs a password or decryption first | Decrypt with `qpdf --decrypt input.pdf output.pdf`, then retry |
| `the PDF has zero pages` | The PDF is empty or corrupt | Check the source file and export a valid PDF |
| `unsupported format` | The file type is outside the supported surface | Convert/save to a supported format first |
| `gif is not supported` | GIFs are intentionally rejected | Ask for a still image or document format instead |
| `OPENROUTER_API_KEY is missing` | `--verify` needed a remote retry but no key was set | Export the key or rerun without `--verify` |

## Best Practices

- Prefer bare path mode for simple local runs.
- Prefer JSON mode when another tool or agent is constructing the request.
- Use `--verify` only after checking whether the local output actually has markers worth fixing.
- For setup, troubleshooting, architecture, and maintenance caveats, see `AGENTS.md` in this repo.
