export interface ExtractedPdfPage {
    page: number;
    markdown: string;
    needsOcr: boolean;
}

export interface MathDensitySignals {
    visibleChars: number;
    wordCount: number;
    unicodeMathOperators: number;
    greekLetters: number;
    singleLetterTokens: number;
    equationLineCount: number;
    functionVariablePairs: number;
    subOrSuperPatterns: number;
    operatorSignal: number;
    singleLetterSignal: number;
    equationSignal: number;
    functionSignal: number;
    subOrSuperSignal: number;
    score: number;
}

export interface PlannedPdfRoutes {
    nativePageIndices: number[];
    nativeMarkdownByPage: Map<number, string>;
    ocrPageIndices: number[];
    mathEscalatedPageIndices: number[];
    fallbackOcrPageIndices: number[];
    mathSignalsByPage: Map<number, MathDensitySignals>;
}

const UNICODE_MATH_OPERATOR_PATTERN = /[\u2200-\u22FF\u27C0-\u27EF\u2A00-\u2AFF]/gu;
const GREEK_LETTER_PATTERN = /[\u0370-\u03FF]/gu;
const SINGLE_LETTER_TOKEN_PATTERN = /\b[A-Za-z]\b/g;
const WORD_PATTERN = /[A-Za-z]+/g;
const EQUATION_LINE_PATTERN = /^.*(?:=|\\|_|\^|\b(?:softmax|log|exp|sin|cos|max|min)\b).*$/gmi;
const FUNCTION_VARIABLE_PATTERN = /(?:\b(?:softmax|log|exp|sin|cos|max|min)\b[^\n]{0,20}\b[A-Za-z]\b|\b[A-Za-z]\b[^\n]{0,20}\b(?:softmax|log|exp|sin|cos|max|min)\b)/gi;
const SUB_OR_SUPER_PATTERN = /[A-Za-z](?:_\{?[^\s]+|\^\{?[^\s]+)/g;
const IMAGE_MARKDOWN_PATTERN = /!\[[^\]]*\]\([^\)]+\)/g;
const NON_WHITESPACE_PATTERN = /\S/g;
const ALPHANUMERIC_PATTERN = /[A-Za-z0-9]/g;
const NEAR_EMPTY_MIN_VISIBLE_CHARS = 32;

export function analyzeMathDensity(markdown: string): MathDensitySignals {
    const visibleChars = countMatches(stripImages(markdown), NON_WHITESPACE_PATTERN);
    const safeVisibleChars = Math.max(1, visibleChars);
    const wordCount = Math.max(1, countMatches(markdown, WORD_PATTERN));
    const unicodeMathOperators = countMatches(markdown, UNICODE_MATH_OPERATOR_PATTERN);
    const greekLetters = countMatches(markdown, GREEK_LETTER_PATTERN);
    const singleLetterTokens = countMatches(markdown, SINGLE_LETTER_TOKEN_PATTERN);
    const equationLineCount = countMatches(markdown, EQUATION_LINE_PATTERN);
    const functionVariablePairs = countMatches(markdown, FUNCTION_VARIABLE_PATTERN);
    const subOrSuperPatterns = countMatches(markdown, SUB_OR_SUPER_PATTERN);

    const operatorSignal = clamp01(((unicodeMathOperators + greekLetters) / safeVisibleChars) / 0.0015);
    const singleLetterSignal = clamp01((singleLetterTokens / wordCount) / 0.06);
    const equationSignal = clamp01(equationLineCount / 3);
    const functionSignal = clamp01(functionVariablePairs);
    const subOrSuperSignal = clamp01(subOrSuperPatterns / 2);
    const score = Number((
        (operatorSignal * 0.35)
        + (singleLetterSignal * 0.25)
        + (equationSignal * 0.25)
        + (functionSignal * 0.10)
        + (subOrSuperSignal * 0.05)
    ).toFixed(4));

    return {
        visibleChars,
        wordCount,
        unicodeMathOperators,
        greekLetters,
        singleLetterTokens,
        equationLineCount,
        functionVariablePairs,
        subOrSuperPatterns,
        operatorSignal,
        singleLetterSignal,
        equationSignal,
        functionSignal,
        subOrSuperSignal,
        score,
    };
}

export function isNearEmptyNativeMarkdown(markdown: string): boolean {
    return countMatches(stripImages(markdown), ALPHANUMERIC_PATTERN) < NEAR_EMPTY_MIN_VISIBLE_CHARS;
}

export function planPdfRoutes(options: {
    pageCount: number;
    requestedNativePageIndices: number[];
    classifierOcrPageIndices: number[];
    extractedPages: ExtractedPdfPage[];
    extractionOcrPageNumbers?: number[];
    mathThreshold: number;
}): PlannedPdfRoutes {
    const requestedNativePageIndices = normalizePageIndices(options.requestedNativePageIndices, options.pageCount);
    const classifierOcrSet = new Set(normalizePageIndices(options.classifierOcrPageIndices, options.pageCount));
    const extractionOcrSet = new Set(normalizePageNumbersToIndices(options.extractionOcrPageNumbers ?? [], options.pageCount));
    const extractedPageMap = new Map<number, ExtractedPdfPage>();

    for (const page of options.extractedPages) {
        if (!requestedNativePageIndices.includes(page.page)) {
            continue;
        }
        extractedPageMap.set(page.page, page);
    }

    const nativeMarkdownByPage = new Map<number, string>();
    const mathEscalatedPageIndices = new Set<number>();
    const fallbackOcrPageIndices = new Set<number>();
    const mathSignalsByPage = new Map<number, MathDensitySignals>();

    for (const pageIndex of requestedNativePageIndices) {
        const extracted = extractedPageMap.get(pageIndex);
        if (!extracted) {
            fallbackOcrPageIndices.add(pageIndex);
            continue;
        }

        if (extracted.needsOcr || extractionOcrSet.has(pageIndex) || isNearEmptyNativeMarkdown(extracted.markdown)) {
            fallbackOcrPageIndices.add(pageIndex);
            continue;
        }

        const signals = analyzeMathDensity(extracted.markdown);
        mathSignalsByPage.set(pageIndex, signals);
        if (signals.score >= options.mathThreshold) {
            mathEscalatedPageIndices.add(pageIndex);
            continue;
        }

        nativeMarkdownByPage.set(pageIndex, extracted.markdown);
    }

    const ocrPageSet = new Set<number>(classifierOcrSet);
    for (const pageIndex of mathEscalatedPageIndices) {
        ocrPageSet.add(pageIndex);
    }
    for (const pageIndex of fallbackOcrPageIndices) {
        ocrPageSet.add(pageIndex);
    }

    return {
        nativePageIndices: sortAscending([...nativeMarkdownByPage.keys()]),
        nativeMarkdownByPage,
        ocrPageIndices: sortAscending([...ocrPageSet]),
        mathEscalatedPageIndices: sortAscending([...mathEscalatedPageIndices]),
        fallbackOcrPageIndices: sortAscending([...fallbackOcrPageIndices]),
        mathSignalsByPage,
    };
}

export function normalizePageIndices(values: number[], pageCount: number): number[] {
    const normalized = new Set<number>();

    for (const value of values) {
        if (!Number.isInteger(value) || value < 0 || value >= pageCount) {
            continue;
        }
        normalized.add(value);
    }

    return sortAscending([...normalized]);
}

function normalizePageNumbersToIndices(values: number[], pageCount: number): number[] {
    return normalizePageIndices(values.map((value) => value - 1), pageCount);
}

function countMatches(text: string, pattern: RegExp): number {
    const matches = text.match(pattern);
    return matches === null ? 0 : matches.length;
}

function stripImages(markdown: string): string {
    return markdown.replace(IMAGE_MARKDOWN_PATTERN, " ");
}

function clamp01(value: number): number {
    if (!Number.isFinite(value) || value <= 0) {
        return 0;
    }

    if (value >= 1) {
        return 1;
    }

    return value;
}

function sortAscending(values: number[]): number[] {
    return [...values].sort((left, right) => left - right);
}
