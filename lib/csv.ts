import { readFileSync } from "node:fs";
import { TranscribeError } from "./errors.js";

export interface CsvConversion {
    markdown: string;
    rows: number;
    columns: number;
    /** The parsed records (header row first), padded to the table width. */
    records: string[][];
}

/**
 * Convert a delimited-text file into a GitHub-flavored markdown table.
 * Deterministic, dependency-free, RFC 4180-style quoting:
 *  - fields may be wrapped in double quotes
 *  - quoted fields may contain the delimiter, CR, LF, and escaped quotes ("")
 * The first record is treated as the header row.
 */
export function convertCsvFileToMarkdown(inputPath: string): CsvConversion {
    const raw = readFileSync(inputPath, "utf-8");
    const delimiter = inputPath.toLowerCase().endsWith(".tsv") ? "\t" : ",";
    return convertCsvTextToMarkdown(raw, delimiter);
}

export function convertCsvTextToMarkdown(text: string, delimiter: string): CsvConversion {
    const records = parseDelimited(stripBom(text), delimiter);

    if (records.length === 0) {
        throw new TranscribeError("EMPTY_INPUT", "transcribe-cli: the CSV file has no rows to convert.");
    }

    const columnCount = records.reduce((max, record) => Math.max(max, record.length), 0);
    const header = padRow(records[0] ?? [], columnCount);
    const bodyRecords = records.slice(1).map((record) => padRow(record, columnCount));

    const lines: string[] = [];
    lines.push(renderRow(header));
    lines.push(renderSeparator(columnCount));
    for (const record of bodyRecords) {
        lines.push(renderRow(record));
    }

    return {
        markdown: `${lines.join("\n")}\n`,
        rows: records.length,
        columns: columnCount,
        records: [header, ...bodyRecords],
    };
}

function parseDelimited(text: string, delimiter: string): string[][] {
    const records: string[][] = [];
    let field = "";
    let record: string[] = [];
    let inQuotes = false;
    let sawAnyContent = false;

    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];

        if (inQuotes) {
            if (char === '"') {
                if (text[index + 1] === '"') {
                    field += '"';
                    index += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                field += char;
            }
            continue;
        }

        if (char === '"') {
            inQuotes = true;
            sawAnyContent = true;
            continue;
        }

        if (char === delimiter) {
            record.push(field);
            field = "";
            sawAnyContent = true;
            continue;
        }

        if (char === "\n" || char === "\r") {
            if (char === "\r" && text[index + 1] === "\n") {
                index += 1;
            }
            record.push(field);
            records.push(record);
            field = "";
            record = [];
            sawAnyContent = false;
            continue;
        }

        field += char;
        sawAnyContent = true;
    }

    if (sawAnyContent || field.length > 0 || record.length > 0) {
        record.push(field);
        records.push(record);
    }

    return records;
}

function padRow(record: string[], columnCount: number): string[] {
    if (record.length >= columnCount) {
        return record;
    }
    return [...record, ...Array<string>(columnCount - record.length).fill("")];
}

function renderRow(cells: string[]): string {
    return `| ${cells.map(escapeCell).join(" | ")} |`;
}

function renderSeparator(columnCount: number): string {
    return `| ${Array<string>(columnCount).fill("---").join(" | ")} |`;
}

function escapeCell(value: string): string {
    return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function stripBom(text: string): string {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
