import katex from "katex";

export interface FormulaIssue {
    start: number;
    end: number;
    latex: string;
    error: string;
}

export interface FormulaVerificationResult {
    markdown: string;
    issues: FormulaIssue[];
}

interface FormulaSegment {
    start: number;
    end: number;
    latex: string;
}

export function verifyMarkdownFormulas(markdown: string): FormulaVerificationResult {
    const issues = findFormulaIssues(markdown);
    if (issues.length === 0) {
        return {
            markdown,
            issues,
        };
    }

    let updated = markdown;
    for (const issue of [...issues].sort((left, right) => right.start - left.start)) {
        updated = `${updated.slice(0, issue.start)}${buildFormulaMarker(issue.error)}${updated.slice(issue.start)}`;
    }

    return {
        markdown: updated,
        issues,
    };
}

export function findFormulaIssues(markdown: string): FormulaIssue[] {
    const segments = findFormulaSegments(markdown);
    const issues: FormulaIssue[] = [];

    for (const segment of segments) {
        const error = tryRenderFormula(segment.latex);
        if (error !== null) {
            issues.push({
                start: segment.start,
                end: segment.end,
                latex: segment.latex,
                error,
            });
        }
    }

    return issues;
}

export function buildFormulaMarker(error: string): string {
    return `<!-- transcribe-cli: formula did not compile: ${sanitizeCommentText(error)} -->`;
}

function findFormulaSegments(markdown: string): FormulaSegment[] {
    const segments: FormulaSegment[] = [];
    let index = 0;
    let inFence = false;
    let inInlineCode = false;

    while (index < markdown.length) {
        if (markdown.startsWith("```", index)) {
            inFence = !inFence;
            index += 3;
            continue;
        }

        if (!inFence && markdown[index] === "`") {
            inInlineCode = !inInlineCode;
            index += 1;
            continue;
        }

        if (inFence || inInlineCode) {
            index += 1;
            continue;
        }

        if (markdown[index] !== "$" || markdown[index - 1] === "\\") {
            index += 1;
            continue;
        }

        const isDisplay = markdown[index + 1] === "$";
        const delimiter = isDisplay ? "$$" : "$";
        const start = index;
        const contentStart = index + delimiter.length;
        const end = findClosingDelimiter(markdown, contentStart, delimiter, isDisplay);

        if (end === -1) {
            index += delimiter.length;
            continue;
        }

        segments.push({
            start,
            end: end + delimiter.length,
            latex: markdown.slice(contentStart, end),
        });
        index = end + delimiter.length;
    }

    return segments;
}

function findClosingDelimiter(markdown: string, start: number, delimiter: string, isDisplay: boolean): number {
    let index = start;

    while (index < markdown.length) {
        if (!isDisplay && markdown[index] === "\n") {
            return -1;
        }

        if (markdown.startsWith(delimiter, index) && markdown[index - 1] !== "\\") {
            return index;
        }

        index += 1;
    }

    return -1;
}

function tryRenderFormula(latex: string): string | null {
    try {
        katex.renderToString(latex.trim(), { throwOnError: true });
        return null;
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}

export function sanitizeCommentText(value: string): string {
    return value.replace(/--/g, "- -").replace(/\s+/g, " ").trim();
}
