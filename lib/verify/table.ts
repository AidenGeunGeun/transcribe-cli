import { sanitizeCommentText } from "./formula.js";

export interface TableIssue {
    start: number;
    end: number;
    reason: string;
}

export interface TableVerificationResult {
    markdown: string;
    issues: TableIssue[];
}

interface TableBlock {
    start: number;
    end: number;
    markdown: string;
}

export function verifyMarkdownTables(markdown: string): TableVerificationResult {
    const blocks = findPipeTableBlocks(markdown);
    const issues: TableIssue[] = [];

    for (const block of blocks) {
        const reason = validatePipeTable(block.markdown);
        if (reason !== null) {
            issues.push({
                start: block.start,
                end: block.end,
                reason,
            });
        }
    }

    if (issues.length === 0) {
        return {
            markdown,
            issues,
        };
    }

    let updated = markdown;
    for (const issue of [...issues].sort((left, right) => right.start - left.start)) {
        updated = `${updated.slice(0, issue.start)}${buildTableMarker(issue.reason)}\n${updated.slice(issue.start)}`;
    }

    return {
        markdown: updated,
        issues,
    };
}

export function validatePipeTable(markdown: string): string | null {
    const rawLines = markdown.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
    if (rawLines.length < 3) {
        return "expected a header row, separator row, and at least one data row";
    }

    if (!looksLikePipeRow(rawLines[0])) {
        return "missing header row";
    }

    if (!isSeparatorRow(rawLines[1])) {
        return "missing separator row";
    }

    const headerCells = splitPipeRow(rawLines[0]);
    if (headerCells.length === 0) {
        return "header row is empty";
    }

    const dataLines = rawLines.slice(2);
    if (dataLines.length === 0) {
        return "expected at least one data row";
    }

    for (let index = 0; index < dataLines.length; index += 1) {
        const row = dataLines[index];
        if (!looksLikePipeRow(row)) {
            return `row ${index + 1} is not a pipe table row`;
        }

        const cellCount = splitPipeRow(row).length;
        if (cellCount !== headerCells.length) {
            return `row ${index + 1} has ${cellCount} columns; expected ${headerCells.length}`;
        }
    }

    return null;
}

export function buildTableMarker(reason: string): string {
    return `<!-- transcribe-cli: table failed structure check: ${sanitizeCommentText(reason)} -->`;
}

export function countPipeTableColumns(line: string): number {
    return splitPipeRow(line).length;
}

function findPipeTableBlocks(markdown: string): TableBlock[] {
    const lines = markdown.split("\n");
    const blocks: TableBlock[] = [];
    let offset = 0;

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        if (!looksLikePipeRow(line)) {
            offset += line.length + 1;
            continue;
        }

        const start = offset;
        const tableLines = [line];
        let endOffset = offset + line.length + 1;
        let cursor = index + 1;

        while (cursor < lines.length) {
            const candidate = lines[cursor] ?? "";
            if (!looksLikePipeRow(candidate)) {
                break;
            }
            tableLines.push(candidate);
            endOffset += candidate.length + 1;
            cursor += 1;
        }

        if (tableLines.length < 2) {
            offset += line.length + 1;
            continue;
        }

        blocks.push({
            start,
            end: endOffset,
            markdown: tableLines.join("\n"),
        });

        index = cursor - 1;
        offset = endOffset;
    }

    return blocks;
}

function looksLikePipeRow(line: string): boolean {
    const trimmed = line.trim();
    return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 2;
}

function isSeparatorRow(line: string): boolean {
    const cells = splitPipeRow(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function splitPipeRow(line: string): string[] {
    return line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim());
}
