import { sanitizeCommentText } from "./formula.js";

const LATIN_CHAR_PATTERN = /[A-Za-z]/g;
const NON_LATIN_CHAR_PATTERN = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff\u0400-\u04ff]/g;
const NON_LATIN_RUN_PATTERN = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff\u0400-\u04ff]{20,}/g;
const LATIN_RUN_PATTERN = /[A-Za-z][A-Za-z0-9\s,.;:'"()\-\/]{19,}/g;

export interface TextIssue {
    start: number;
    end: number;
    reason: string;
}

export interface TextVerificationResult {
    markdown: string;
    issues: TextIssue[];
}

interface TextBlock {
    start: number;
    end: number;
    markdown: string;
}

export function verifyMarkdownTextBlocks(markdown: string, minimumLength: number): TextVerificationResult {
    const blocks = findTextBlocks(markdown, minimumLength);
    const issues: TextIssue[] = [];

    for (const block of blocks) {
        const reason = detectSuspiciousText(block.markdown);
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
        updated = `${updated.slice(0, issue.start)}${buildTextMarker(issue.reason)}\n${updated.slice(issue.start)}`;
    }

    return {
        markdown: updated,
        issues,
    };
}

export function verifyTextRegion(markdown: string, minimumLength: number): TextVerificationResult {
    if (markdown.trim().length < minimumLength) {
        return {
            markdown,
            issues: [],
        };
    }

    const reason = detectSuspiciousText(markdown);
    if (reason === null) {
        return {
            markdown,
            issues: [],
        };
    }

    return {
        markdown: `${buildTextMarker(reason)}\n${markdown}`,
        issues: [
            {
                start: 0,
                end: markdown.length,
                reason,
            },
        ],
    };
}

export function detectSuspiciousText(markdown: string): string | null {
    const repetition = findRepetitionLoop(markdown);
    if (repetition !== null) {
        return repetition;
    }

    return findLanguageDrift(markdown);
}

export function buildTextMarker(reason: string): string {
    return `<!-- transcribe-cli: suspicious text region: ${sanitizeCommentText(reason)} -->`;
}

function findTextBlocks(markdown: string, minimumLength: number): TextBlock[] {
    const blocks: TextBlock[] = [];
    const parts = markdown.split(/\n{2,}/);
    let offset = 0;

    for (const part of parts) {
        const trimmed = part.trim();
        const start = markdown.indexOf(part, offset);
        const end = start + part.length;
        offset = end;

        if (trimmed.length < minimumLength || !isHeuristicTextBlock(trimmed)) {
            continue;
        }

        blocks.push({
            start,
            end,
            markdown: part,
        });
    }

    return blocks;
}

function isHeuristicTextBlock(block: string): boolean {
    const trimmed = stripLeadingTranscribeComments(block).trim();
    if (trimmed.length === 0) {
        return false;
    }

    if (trimmed.startsWith("#") || trimmed.startsWith(">") || trimmed.startsWith("|") || trimmed.startsWith("$$") || trimmed.startsWith("```") || trimmed.startsWith("![")) {
        return false;
    }

    if (/^(?:- |\* |\d+\.\s)/.test(trimmed)) {
        return false;
    }

    if (trimmed.startsWith("<!--")) {
        return false;
    }

    return true;
}

function findRepetitionLoop(text: string): string | null {
    for (let start = 0; start < text.length; start += 1) {
        for (let length = 8; length <= 24; length += 1) {
            const segment = text.slice(start, start + length);
            if (segment.length < length || /^\s+$/.test(segment)) {
                continue;
            }

            let repeats = 1;
            while (text.slice(start + repeats * length, start + (repeats + 1) * length) === segment) {
                repeats += 1;
            }

            if (repeats >= 5) {
                return `repetition loop detected near \`${truncateSnippet(segment)}\``;
            }
        }
    }

    return null;
}

function findLanguageDrift(text: string): string | null {
    for (const match of text.matchAll(NON_LATIN_RUN_PATTERN)) {
        if (match.index === undefined) {
            continue;
        }
        if (surroundedByOppositeScript(text, match.index, match[0].length, "non-latin")) {
            return "language drift detected: non-Latin run inside mostly Latin context";
        }
    }

    for (const match of text.matchAll(LATIN_RUN_PATTERN)) {
        if (match.index === undefined) {
            continue;
        }
        if (surroundedByOppositeScript(text, match.index, match[0].length, "latin")) {
            return "language drift detected: Latin run inside mostly non-Latin context";
        }
    }

    return null;
}

function surroundedByOppositeScript(text: string, start: number, length: number, dominant: "latin" | "non-latin"): boolean {
    const windowStart = Math.max(0, start - 200);
    const windowEnd = Math.min(text.length, start + length + 200);
    const before = text.slice(windowStart, start);
    const after = text.slice(start + length, windowEnd);
    const context = `${before} ${after}`;

    const latinCount = countMatches(context, LATIN_CHAR_PATTERN);
    const nonLatinCount = countMatches(context, NON_LATIN_CHAR_PATTERN);

    if (dominant === "non-latin") {
        return latinCount >= 20 && latinCount >= nonLatinCount * 2;
    }

    return nonLatinCount >= 20 && nonLatinCount >= latinCount * 2;
}

function countMatches(text: string, pattern: RegExp): number {
    const matches = text.match(pattern);
    return matches === null ? 0 : matches.length;
}

function stripLeadingTranscribeComments(block: string): string {
    return block.replace(/^(?:<!-- transcribe-cli:[\s\S]*?-->\n?)+/, "");
}

function truncateSnippet(value: string): string {
    return value.length <= 24 ? value : `${value.slice(0, 21)}...`;
}
