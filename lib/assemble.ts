import { countPipeTableColumns, validatePipeTable } from "./verify/table.js";

const PAGE_SEPARATOR = "\n\n---\n\n";

export interface AssemblyResult {
    markdown: string;
    mergedParagraphs: number;
    mergedTables: number;
}

export function assemblePdfMarkdown(markdown: string): AssemblyResult {
    const pages = markdown.split(PAGE_SEPARATOR);
    if (pages.length <= 1) {
        return {
            markdown,
            mergedParagraphs: 0,
            mergedTables: 0,
        };
    }

    const assembledPages = [pages[0] ?? ""];
    let mergedParagraphs = 0;
    let mergedTables = 0;

    for (let index = 1; index < pages.length; index += 1) {
        const nextPage = pages[index] ?? "";
        const currentPage = assembledPages.pop() ?? "";

        const tableMerge = maybeMergeTables(currentPage, nextPage);
        if (tableMerge !== null) {
            assembledPages.push(tableMerge);
            mergedTables += 1;
            continue;
        }

        const paragraphMerge = maybeMergeParagraphs(currentPage, nextPage);
        if (paragraphMerge !== null) {
            assembledPages.push(paragraphMerge);
            mergedParagraphs += 1;
            continue;
        }

        assembledPages.push(currentPage, nextPage);
    }

    return {
        markdown: assembledPages.join(PAGE_SEPARATOR),
        mergedParagraphs,
        mergedTables,
    };
}

function maybeMergeParagraphs(leftPage: string, rightPage: string): string | null {
    const leftLastLine = lastMeaningfulLine(leftPage);
    const rightFirstLine = firstMeaningfulLine(rightPage);
    if (leftLastLine === null || rightFirstLine === null) {
        return null;
    }

    if (endsWithTerminalPunctuation(leftLastLine) || startsWithBlockedMarker(rightFirstLine)) {
        return null;
    }

    const leftBlocks = splitBlocks(leftPage);
    const rightBlocks = splitBlocks(rightPage);
    const leftIndex = findLastContentBlockIndex(leftBlocks);
    const rightIndex = findFirstContentBlockIndex(rightBlocks);
    if (leftIndex === -1 || rightIndex === -1) {
        return null;
    }

    const leftBlock = stripLeadingComments(leftBlocks[leftIndex] ?? "");
    const rightBlock = stripLeadingComments(rightBlocks[rightIndex] ?? "");
    const mergedContent = `${leftBlock.content.trimEnd()} ${rightBlock.content.trimStart()}`.trim();

    const mergedBlocks = [
        ...leftBlocks.slice(0, leftIndex),
        ...leftBlock.comments,
        ...rightBlocks.slice(0, rightIndex).filter(isTranscribeCommentBlock),
        ...rightBlock.comments,
        mergedContent,
        ...leftBlocks.slice(leftIndex + 1),
        ...rightBlocks.slice(rightIndex + 1),
    ];

    return joinBlocks(mergedBlocks);
}

function maybeMergeTables(leftPage: string, rightPage: string): string | null {
    const leftBlocks = splitBlocks(leftPage);
    const rightBlocks = splitBlocks(rightPage);
    const leftIndex = findLastContentBlockIndex(leftBlocks);
    const rightIndex = findFirstContentBlockIndex(rightBlocks);
    if (leftIndex === -1 || rightIndex === -1) {
        return null;
    }

    const leftBlock = stripLeadingComments(leftBlocks[leftIndex] ?? "");
    const rightBlock = stripLeadingComments(rightBlocks[rightIndex] ?? "");
    if (!isPipeTableBlock(leftBlock.content) || !looksLikePipeTableRows(rightBlock.content)) {
        return null;
    }

    const leftLines = splitTableLines(leftBlock.content);
    const rightLines = splitTableLines(rightBlock.content);
    if (leftLines.length < 3 || rightLines.length < 2) {
        return null;
    }

    if (countPipeTableColumns(leftLines[0] ?? "") !== countPipeTableColumns(rightLines[0] ?? "")) {
        return null;
    }

    if (rightLines.length > 1 && /^\|/.test(rightLines[1] ?? "") && isSeparatorRow(rightLines[1] ?? "")) {
        return null;
    }

    if (validatePipeTable(leftBlock.content) !== null) {
        return null;
    }

    const mergedTable = [...leftLines, ...rightLines].join("\n");
    const mergedBlocks = [
        ...leftBlocks.slice(0, leftIndex),
        ...leftBlock.comments,
        ...rightBlocks.slice(0, rightIndex).filter(isTranscribeCommentBlock),
        ...rightBlock.comments,
        mergedTable,
        ...leftBlocks.slice(leftIndex + 1),
        ...rightBlocks.slice(rightIndex + 1),
    ];

    return joinBlocks(mergedBlocks);
}

function splitBlocks(page: string): string[] {
    return page.split(/\n{2,}/).filter((block) => block.trim().length > 0);
}

function joinBlocks(blocks: string[]): string {
    return blocks.filter((block) => block.trim().length > 0).join("\n\n");
}

function findFirstContentBlockIndex(blocks: string[]): number {
    return blocks.findIndex((block) => stripLeadingComments(block).content.trim().length > 0);
}

function findLastContentBlockIndex(blocks: string[]): number {
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
        if (stripLeadingComments(blocks[index] ?? "").content.trim().length > 0) {
            return index;
        }
    }
    return -1;
}

function firstMeaningfulLine(page: string): string | null {
    for (const line of page.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length === 0 || isTranscribeCommentLine(trimmed)) {
            continue;
        }
        return trimmed;
    }
    return null;
}

function lastMeaningfulLine(page: string): string | null {
    const lines = page.split("\n");
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        const trimmed = (lines[index] ?? "").trim();
        if (trimmed.length === 0 || isTranscribeCommentLine(trimmed)) {
            continue;
        }
        return trimmed;
    }
    return null;
}

function endsWithTerminalPunctuation(line: string): boolean {
    const trimmed = line.trim();
    return /(\$\$|[.!?]|["'”’)\]])$/.test(trimmed);
}

function startsWithBlockedMarker(line: string): boolean {
    const trimmed = line.trim();
    return trimmed.startsWith("#")
        || trimmed.startsWith(">")
        || trimmed.startsWith("|")
        || trimmed.startsWith("$$")
        || trimmed.startsWith("!")
        || /^\d+(?:\.\d+)*\s/.test(trimmed)
        || /^(?:- |\* |\d+\.\s)/.test(trimmed);
}

function stripLeadingComments(block: string): { comments: string[]; content: string } {
    const comments: string[] = [];
    const lines = block.split("\n");
    let index = 0;

    while (index < lines.length) {
        const line = (lines[index] ?? "").trim();
        if (!isTranscribeCommentLine(line)) {
            break;
        }
        comments.push(lines[index] ?? "");
        index += 1;
    }

    return {
        comments,
        content: lines.slice(index).join("\n"),
    };
}

function isPipeTableBlock(block: string): boolean {
    const lines = splitTableLines(block);
    return lines.length >= 2 && isSeparatorRow(lines[1] ?? "");
}

function looksLikePipeTableRows(block: string): boolean {
    const lines = splitTableLines(block);
    return lines.length >= 1 && lines.every((line) => line.startsWith("|") && line.endsWith("|"));
}

function splitTableLines(block: string): string[] {
    return block.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
}

function isSeparatorRow(line: string): boolean {
    return /^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(line.trim());
}

function isTranscribeCommentBlock(block: string): boolean {
    return block.trim().split("\n").every((line) => isTranscribeCommentLine(line.trim()));
}

function isTranscribeCommentLine(line: string): boolean {
    return line.startsWith("<!-- transcribe-cli:") && line.endsWith("-->");
}
