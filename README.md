# transcribe-cli

Local document-to-markdown CLI for papers, theses, lecture notes, spreadsheets, and scanned document images. Deterministic formats stay deterministic, PDFs and images go through local GLM-OCR on oMLX, and suspicious OCR output is marked instead of silently trusted.

Local files only. This tool does not fetch URLs or scrape webpages.

## Install

From `~/projects/agents/tools`:

```bash
packages/transcribe-cli/scripts/install.sh
```

That script builds the CLI when needed, then creates:

- `~/.local/bin/transcribe-cli`
- `~/.config/oco/skills/transcribe-cli/SKILL.md`

Setup details for `pandoc`, the package-local Python bridge, and oMLX live in `packages/transcribe-cli/AGENTS.md`.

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
- `imgs/` figure paths in the markdown when GLM-OCR extracts images from a PDF or document image run

`--verify` only kicks in for flagged OCR-backed regions and requires `OPENROUTER_API_KEY`.

## Supported Formats

| Input | Path | Model used | Notes |
| --- | --- | --- | --- |
| PDF | Python bridge -> glmocr SDK -> oMLX | Yes | Cross-page assembly, verification markers, optional `--verify` retry |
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

- Setup, architecture, troubleshooting, and maintenance risks: `packages/transcribe-cli/AGENTS.md`
- Design rationale: `specs/transcribe-cli.md`

## License

MIT. See `LICENSE`.
