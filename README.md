# transcribe-cli

Local document-to-markdown CLI for papers, theses, lecture notes, spreadsheets, and scanned document images.

- Deterministic formats stay deterministic.
- PDFs are now classified up front and routed per page: clean text pages use `@firecrawl/pdf-inspector`, while scanned pages and math-dense text pages still use local GLM-OCR on oMLX.
- Suspicious OCR output is marked instead of silently trusted.

Local files only. This tool does not fetch URLs or scrape webpages.

## Install

From the `transcribe-cli` repo root:

```bash
npm install
scripts/install.sh
```

That script builds the CLI when needed, then creates:

- `~/.local/bin/transcribe-cli`
- `~/.config/oco/skills/transcribe-cli/SKILL.md`

Setup details for `pandoc`, the package-local Python bridge, oMLX, and PDF routing live in `AGENTS.md`.

## Usage

```bash
transcribe-cli /path/to/paper.pdf
transcribe-cli /path/to/paper.pdf --verify
transcribe-cli '{"input":"/path/to/report.docx"}'
printf '%s' '{"input":"/path/to/table.xlsx"}' | transcribe-cli
```

What comes back:

- Markdown on stdout
- A final meter line on stderr
- `imgs/` figure paths in the markdown when OCR handled those regions

For PDF runs the stderr meter also reports the routing choice with `pdf-type`, `classify-time`, `native-pages`, `ocr-pages`, and `math-escalated-pages`.

`--verify` only kicks in for flagged OCR-backed regions and requires `OPENROUTER_API_KEY`.

## Supported Formats

| Input | Path | Model used | Notes |
| --- | --- | --- | --- |
| PDF | `pdf-inspector` for native pages, GLM-OCR bridge for OCR pages | Only on OCR pages | Per-page routing, cross-page assembly, verification markers, optional `--verify` retry on OCR-backed regions |
| DOCX | `pandoc` | No | Local deterministic conversion |
| XLSX | SheetJS | No | One markdown table block per sheet |
| HWP | `kordoc` | No | Local deterministic conversion |
| HWPX | `kordoc` | No | Local deterministic conversion |
| PNG | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for document images |
| JPG / JPEG | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for document images |
| BMP | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for document images |
| WebP | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for document images |
| TIFF / TIF | Python bridge -> glmocr SDK -> oMLX | Yes | OCR for document images |
| GIF | Rejected | No | Animated formats are not document inputs |

## More Detail

- Setup, architecture, troubleshooting, and maintenance risks: `AGENTS.md`

## License

MIT. See `LICENSE`.
