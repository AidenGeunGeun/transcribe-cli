# transcribe-cli

Local **PDF-to-markdown** CLI built on [opendataloader-pdf](https://github.com/opendataloader-project/opendataloader-pdf),
with deterministic **CSV/TSV** table conversion.

- PDFs run through opendataloader-pdf, fully local, no data leaves your machine.
- Hybrid mode (scanned-page OCR, complex tables, LaTeX formulas, figure descriptions) is **on by default**.
- The hybrid backend is auto-started and kept warm — no second terminal to manage.
- CSV/TSV converts deterministically to a markdown table.

Local files only. This tool does not fetch URLs.

## Install

From the `transcribe-cli` repo root:

```bash
npm install
scripts/install.sh                 # build + link the CLI and skill (native mode ready)
scripts/install.sh --with-hybrid   # also provision the Python hybrid backend (heavy)
```

`scripts/install.sh` creates:

- `~/.local/bin/transcribe-cli`
- a `transcribe-cli` skill link in every detected harness (OpenCode, Codex, Cursor), all pointing
  at the single source of truth `skill/SKILL.md`.

Requirements: Node 20.19+, Java 11+ (bundled engine is a JAR). Hybrid mode adds Python 3.12 + `uv`.

## Usage

```bash
transcribe-cli /path/to/paper.pdf                 # markdown on stdout (hybrid by default)
transcribe-cli /path/to/paper.pdf --no-hybrid     # native engine only (fast, digital-text PDFs)
transcribe-cli /path/to/paper.pdf --json          # structured JSON: page numbers + bounding boxes
transcribe-cli /path/to/table.csv                 # markdown table
transcribe-cli '{"input":"/path/to/report.pdf"}'  # JSON request on argv
printf '%s' '{"input":"/path/to/paper.pdf"}' | transcribe-cli
```

What comes back:

- Markdown (or JSON with `--json`) on stdout
- A meter line on stderr: `format`, `mode`, `backend`, `figures`, `elapsed` (piped runs get only this line; an interactive first run may also show a one-time "starting backend" notice)
- Extracted figures in a `<name>.imgs/` folder next to the input, referenced from the markdown

## Supported formats

| Input | Path | Notes |
| --- | --- | --- |
| PDF | opendataloader-pdf | Text, tables, headings, reading order; + OCR / LaTeX formulas / figure descriptions in hybrid mode |
| CSV / TSV | built-in parser | One markdown table per file; RFC 4180 quoting; ragged rows padded |

For Word or HWP, export to PDF first. For Excel, save as CSV first.

## More detail

- Setup, architecture, troubleshooting, and maintenance notes: `AGENTS.md`

## License

MIT. See `LICENSE`. The bundled engine, opendataloader-pdf, is Apache-2.0.
