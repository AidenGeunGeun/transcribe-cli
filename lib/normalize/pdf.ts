import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyPdf, extractPagesMarkdown } from "@firecrawl/pdf-inspector";
import { loadBridgeMetadata } from "../bridge-metadata.js";
import { TranscribeError } from "../errors.js";
import { normalizePageIndices, planPdfRoutes } from "../pdf-routing.js";
import type {
    BackendConfig,
    BridgeMetadata,
    BridgeRegionJson,
    BridgeRunResult,
    BridgeRunner,
    ClassifyConfig,
    PdfRoutingInfo,
} from "../types.js";
import { transcribeWithBridge } from "./image.js";

type PdfTypeName = PdfRoutingInfo["pdfType"];

interface PdfClassificationResult {
    pdfType: PdfTypeName;
    pageCount: number;
    pagesNeedingOcr: number[];
    confidence: number;
}

interface PagesExtractionResult {
    pages: Array<{
        page: number;
        markdown: string;
        needsOcr: boolean;
    }>;
    pagesNeedingOcr: number[];
}

interface PdfInspectorApi {
    classifyPdf: (buffer: Buffer) => PdfClassificationResult;
    extractPagesMarkdown: (buffer: Buffer, pages: number[]) => PagesExtractionResult;
}

export async function transcribePdfWithRouting(options: {
    filePath: string;
    buffer: Buffer;
    packageRoot: string;
    backend: BackendConfig;
    classifyConfig: ClassifyConfig;
    runner?: BridgeRunner;
    onProgressLine?: (line: string) => void;
    pdfInspector?: PdfInspectorApi;
    metadataLoader?: (jsonPath: string) => BridgeMetadata;
    metadataWriter?: (metadata: BridgeMetadata) => string;
}): Promise<BridgeRunResult> {
    const pdfInspector = options.pdfInspector ?? { classifyPdf, extractPagesMarkdown };
    const metadataLoader = options.metadataLoader ?? loadBridgeMetadata;
    const metadataWriter = options.metadataWriter ?? writeBridgeMetadataFile;

    if (!options.classifyConfig.enabled) {
        return await fullOcrWithoutClassification({
            filePath: options.filePath,
            packageRoot: options.packageRoot,
            backend: options.backend,
            runner: options.runner,
            onProgressLine: options.onProgressLine,
            metadataLoader,
        });
    }

    let classification: PdfClassificationResult;
    let classifyTimeMs = 0;

    const classifyStartedAt = process.hrtime.bigint();
    try {
        classification = normalizeClassificationResult(pdfInspector.classifyPdf(options.buffer));
    } catch (error) {
        classifyTimeMs = elapsedSince(classifyStartedAt);
        return await fallbackToFullOcr({
            filePath: options.filePath,
            packageRoot: options.packageRoot,
            backend: options.backend,
            runner: options.runner,
            onProgressLine: options.onProgressLine,
            metadataLoader,
            pdfType: "Scanned",
            classifyTimeMs,
            warning: buildPdfInspectorWarning(error),
        });
    }
    classifyTimeMs = elapsedSince(classifyStartedAt);

    const forceFullOcr = classification.pdfType === "Scanned"
        || classification.pdfType === "ImageBased";
    if (forceFullOcr) {
        const bridgeResult = await transcribeWithBridge({
            filePath: options.filePath,
            packageRoot: options.packageRoot,
            backend: options.backend,
            runner: options.runner,
            onProgressLine: options.onProgressLine,
        });

        return {
            ...bridgeResult,
            pdfRouting: {
                pdfType: classification.pdfType,
                classifyTimeMs,
                nativePages: 0,
                ocrPages: classification.pageCount,
                mathEscalatedPages: 0,
            },
        };
    }

    const classifierOcrPageIndices = normalizePageIndices(classification.pagesNeedingOcr, classification.pageCount);
    const requestedNativePageIndices = buildRequestedNativePages(classification.pageCount, classifierOcrPageIndices);

    let extraction: PagesExtractionResult = { pages: [], pagesNeedingOcr: [] };
    if (requestedNativePageIndices.length > 0) {
        try {
            extraction = normalizeExtractionResult(
                pdfInspector.extractPagesMarkdown(options.buffer, requestedNativePageIndices),
                classification.pageCount,
            );
        } catch (error) {
            return await fallbackToFullOcr({
                filePath: options.filePath,
                packageRoot: options.packageRoot,
                backend: options.backend,
                runner: options.runner,
                onProgressLine: options.onProgressLine,
                metadataLoader,
                pdfType: classification.pdfType,
                classifyTimeMs,
                warning: buildPdfInspectorWarning(error),
            });
        }
    }

    const plannedRoutes = planPdfRoutes({
        pageCount: classification.pageCount,
        requestedNativePageIndices,
        classifierOcrPageIndices,
        extractedPages: extraction.pages,
        extractionOcrPageNumbers: extraction.pagesNeedingOcr,
        mathThreshold: options.classifyConfig.math_density_threshold,
    });

    if (plannedRoutes.ocrPageIndices.length === 0) {
        return {
            markdown: "",
            stderr: "",
            jsonPath: metadataWriter(buildHybridMetadata({
                sourcePath: options.filePath,
                totalPages: classification.pageCount,
                nativeMarkdownByPage: plannedRoutes.nativeMarkdownByPage,
            })),
            pdfRouting: buildRoutingInfo(classification.pdfType, classifyTimeMs, plannedRoutes.nativePageIndices.length, 0, plannedRoutes.mathEscalatedPageIndices.length),
        };
    }

    const ocrBridgeResult = await transcribeWithBridge({
        filePath: options.filePath,
        packageRoot: options.packageRoot,
        backend: options.backend,
        pageNumbers: toPageNumbers(plannedRoutes.ocrPageIndices),
        runner: options.runner,
        onProgressLine: options.onProgressLine,
    });

    if (plannedRoutes.nativePageIndices.length === 0) {
        return {
            ...ocrBridgeResult,
            pdfRouting: buildRoutingInfo(
                classification.pdfType,
                classifyTimeMs,
                0,
                plannedRoutes.ocrPageIndices.length,
                plannedRoutes.mathEscalatedPageIndices.length,
            ),
        };
    }

    if (!ocrBridgeResult.jsonPath) {
        throw new TranscribeError("BRIDGE_FAILED", "transcribe-cli: OCR bridge metadata is missing for routed PDF pages.");
    }

    const hybridMetadata = buildHybridMetadata({
        sourcePath: options.filePath,
        totalPages: classification.pageCount,
        nativeMarkdownByPage: plannedRoutes.nativeMarkdownByPage,
        ocrMetadata: metadataLoader(ocrBridgeResult.jsonPath),
    });
    const hybridJsonPath = metadataWriter(hybridMetadata);

    return {
        markdown: "",
        stderr: replaceJsonResultPath(ocrBridgeResult.stderr, hybridJsonPath),
        jsonPath: hybridJsonPath,
        pdfRouting: buildRoutingInfo(
            classification.pdfType,
            classifyTimeMs,
            plannedRoutes.nativePageIndices.length,
            plannedRoutes.ocrPageIndices.length,
            plannedRoutes.mathEscalatedPageIndices.length,
        ),
    };
}

async function fullOcrWithoutClassification(options: {
    filePath: string;
    packageRoot: string;
    backend: BackendConfig;
    runner?: BridgeRunner;
    onProgressLine?: (line: string) => void;
    metadataLoader: (jsonPath: string) => BridgeMetadata;
}): Promise<BridgeRunResult> {
    const bridgeResult = await transcribeWithBridge({
        filePath: options.filePath,
        packageRoot: options.packageRoot,
        backend: options.backend,
        runner: options.runner,
        onProgressLine: options.onProgressLine,
    });
    const totalPages = bridgeResult.jsonPath ? options.metadataLoader(bridgeResult.jsonPath).total_pages : 0;

    return {
        ...bridgeResult,
        pdfRouting: buildRoutingInfo("Scanned", 0, 0, totalPages, 0),
    };
}

function normalizeClassificationResult(value: unknown): PdfClassificationResult {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("pdf-inspector returned a malformed classification result.");
    }

    const record = value as Record<string, unknown>;
    const pdfType = normalizePdfType(record.pdfType);
    const pageCount = record.pageCount;
    const confidence = record.confidence;

    if (typeof pageCount !== "number" || !Number.isInteger(pageCount) || pageCount <= 0) {
        throw new Error("pdf-inspector returned an invalid page count.");
    }

    if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
        throw new Error("pdf-inspector returned an invalid confidence value.");
    }

    return {
        pdfType,
        pageCount,
        pagesNeedingOcr: Array.isArray(record.pagesNeedingOcr) ? record.pagesNeedingOcr.filter((page): page is number => Number.isInteger(page)) : [],
        confidence,
    };
}

function normalizeExtractionResult(value: unknown, pageCount: number): PagesExtractionResult {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("pdf-inspector returned a malformed page extraction result.");
    }

    const record = value as Record<string, unknown>;
    if (!Array.isArray(record.pages)) {
        throw new Error("pdf-inspector returned a malformed page extraction result.");
    }

    return {
        pages: record.pages
            .filter((page): page is Record<string, unknown> => Boolean(page) && typeof page === "object" && !Array.isArray(page))
            .map((page) => ({
                page: Number.isInteger(page.page) ? Number(page.page) : -1,
                markdown: typeof page.markdown === "string" ? page.markdown : "",
                needsOcr: page.needsOcr === true,
            }))
            .filter((page) => page.page >= 0 && page.page < pageCount),
        pagesNeedingOcr: Array.isArray(record.pagesNeedingOcr)
            ? record.pagesNeedingOcr.filter((page): page is number => Number.isInteger(page))
            : [],
    };
}

function normalizePdfType(value: unknown): PdfTypeName {
    if (value === "TextBased" || value === "Scanned" || value === "ImageBased" || value === "Mixed") {
        return value;
    }

    throw new Error("pdf-inspector returned an invalid pdfType.");
}

function buildRequestedNativePages(pageCount: number, classifierOcrPageIndices: number[]): number[] {
    const classifierOcrSet = new Set(classifierOcrPageIndices);
    const pages: number[] = [];

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
        if (!classifierOcrSet.has(pageIndex)) {
            pages.push(pageIndex);
        }
    }

    return pages;
}

async function fallbackToFullOcr(options: {
    filePath: string;
    packageRoot: string;
    backend: BackendConfig;
    runner?: BridgeRunner;
    onProgressLine?: (line: string) => void;
    metadataLoader: (jsonPath: string) => BridgeMetadata;
    pdfType: PdfTypeName;
    classifyTimeMs: number;
    warning: string;
}): Promise<BridgeRunResult> {
    const bridgeResult = await transcribeWithBridge({
        filePath: options.filePath,
        packageRoot: options.packageRoot,
        backend: options.backend,
        runner: options.runner,
        onProgressLine: options.onProgressLine,
    });
    const totalPages = bridgeResult.jsonPath ? options.metadataLoader(bridgeResult.jsonPath).total_pages : 0;

    return {
        ...bridgeResult,
        stderr: `${options.warning}\n${bridgeResult.stderr}`,
        pdfRouting: buildRoutingInfo(options.pdfType, options.classifyTimeMs, 0, totalPages, 0),
    };
}

function buildHybridMetadata(options: {
    sourcePath: string;
    totalPages: number;
    nativeMarkdownByPage: Map<number, string>;
    ocrMetadata?: BridgeMetadata;
}): BridgeMetadata {
    const successfulPages: number[] = [];
    const failedPages = options.ocrMetadata ? { ...options.ocrMetadata.failed_pages } : {};
    const jsonResult: BridgeRegionJson[][] = [];
    const ocrSuccessMap = new Map<number, BridgeRegionJson[]>();

    if (options.ocrMetadata) {
        options.ocrMetadata.successful_pages.forEach((pageNumber, index) => {
            ocrSuccessMap.set(pageNumber, options.ocrMetadata?.json_result[index] ?? []);
        });
    }

    for (let pageNumber = 1; pageNumber <= options.totalPages; pageNumber += 1) {
        if (failedPages[String(pageNumber)]) {
            continue;
        }

        const nativeMarkdown = options.nativeMarkdownByPage.get(pageNumber - 1);
        if (nativeMarkdown !== undefined) {
            successfulPages.push(pageNumber);
            jsonResult.push([{ index: 0, label: "text", content: nativeMarkdown }]);
            continue;
        }

        const ocrRegions = ocrSuccessMap.get(pageNumber);
        if (ocrRegions !== undefined) {
            successfulPages.push(pageNumber);
            jsonResult.push(ocrRegions);
            continue;
        }

        failedPages[String(pageNumber)] = "missing output from routed extraction";
    }

    return {
        input_kind: "pdf",
        source_path: options.sourcePath,
        total_pages: options.totalPages,
        successful_pages: successfulPages,
        failed_pages: failedPages,
        json_result: jsonResult,
    };
}

function buildRoutingInfo(
    pdfType: PdfTypeName,
    classifyTimeMs: number,
    nativePages: number,
    ocrPages: number,
    mathEscalatedPages: number,
): PdfRoutingInfo {
    return {
        pdfType,
        classifyTimeMs,
        nativePages,
        ocrPages,
        mathEscalatedPages,
    };
}

function toPageNumbers(pageIndices: number[]): number[] {
    return pageIndices.map((pageIndex) => pageIndex + 1);
}

function writeBridgeMetadataFile(metadata: BridgeMetadata): string {
    const jsonPath = join(tmpdir(), `transcribe-cli-${randomUUID()}.json`);
    writeFileSync(jsonPath, `${JSON.stringify(metadata)}\n`, "utf-8");
    return jsonPath;
}

function replaceJsonResultPath(stderr: string, jsonPath: string): string {
    const cleaned = stderr
        .replace(/^transcribe-cli: json-result-path .+\n?/gm, "")
        .replace(/\n{2,}/g, "\n")
        .trimEnd();

    return cleaned.length > 0
        ? `${cleaned}\ntranscribe-cli: json-result-path ${jsonPath}\n`
        : `transcribe-cli: json-result-path ${jsonPath}\n`;
}

function buildPdfInspectorWarning(error: unknown): string {
    const message = error instanceof Error && error.message.trim().length > 0
        ? error.message.trim().replace(/\s+/g, " ")
        : "unknown error";

    return `transcribe-cli: pdf-inspector fast path failed, falling back to full OCR: ${message}`;
}

function elapsedSince(startedAt: bigint): number {
    return Math.max(0, Math.round(Number(process.hrtime.bigint() - startedAt) / 1_000_000));
}
