import { assemblePdfMarkdown } from "./assemble.js";
import { loadBridgeMetadata } from "./bridge-metadata.js";
import { TranscribeError } from "./errors.js";
import { cropRegionWithPython } from "./region-crop.js";
import { requestRemoteVerification } from "./remote-client.js";
import { verifyMarkdownOutput, verifyModelRegionContent } from "./verify/index.js";
import { sanitizeCommentText } from "./verify/formula.js";
import type {
    BridgeMetadata,
    BridgeRegionJson,
    PostProcessStats,
    RemoteVerifyConfig,
    SupportedFormat,
    VerificationConfig,
} from "./types.js";

interface ModelRegion {
    pageNumber: number;
    pageIndex: number;
    regionIndex: number;
    label: string;
    content: string;
    bbox: number[] | null;
    imagePath?: string;
    finalContent: string;
}

interface ModelPage {
    pageNumber: number;
    failureReason?: string;
    regions: ModelRegion[];
}

interface PendingRemoteRegion {
    region: ModelRegion;
    localMarkedContent: string;
}

export async function postProcessMarkdown(options: {
    format: SupportedFormat;
    markdown: string;
    bridgeJsonPath?: string;
    requestVerify: boolean;
    env: NodeJS.ProcessEnv;
    packageRoot: string;
    verificationConfig: VerificationConfig;
    remoteConfig: RemoteVerifyConfig;
    fetchImpl?: typeof fetch;
    cropRunner?: (options: {
        packageRoot: string;
        sourcePath: string;
        pageIndex: number;
        bbox: number[];
    }) => Promise<Buffer>;
}): Promise<{ markdown: string; stats: PostProcessStats }> {
    const stats = createEmptyPostProcessStats();

    let processedMarkdown: string;
    if (options.bridgeJsonPath) {
        const metadata = loadBridgeMetadata(options.bridgeJsonPath);
        processedMarkdown = await postProcessBridgeBackedMarkdown({
            metadata,
            requestVerify: options.requestVerify,
            env: options.env,
            packageRoot: options.packageRoot,
            verificationConfig: options.verificationConfig,
            remoteConfig: options.remoteConfig,
            stats,
            fetchImpl: options.fetchImpl,
            cropRunner: options.cropRunner,
        });
    } else {
        const verified = verifyMarkdownOutput(options.markdown, options.verificationConfig);
        processedMarkdown = verified.markdown;
        mergeVerificationStats(stats, verified.stats);
    }

    if (options.format === "pdf") {
        const assembled = assemblePdfMarkdown(processedMarkdown);
        processedMarkdown = assembled.markdown;
        stats.mergedParagraphs = assembled.mergedParagraphs;
        stats.mergedTables = assembled.mergedTables;
    }

    return {
        markdown: processedMarkdown,
        stats,
    };
}

async function postProcessBridgeBackedMarkdown(options: {
    metadata: BridgeMetadata;
    requestVerify: boolean;
    env: NodeJS.ProcessEnv;
    packageRoot: string;
    verificationConfig: VerificationConfig;
    remoteConfig: RemoteVerifyConfig;
    stats: PostProcessStats;
    fetchImpl?: typeof fetch;
    cropRunner?: (options: {
        packageRoot: string;
        sourcePath: string;
        pageIndex: number;
        bbox: number[];
    }) => Promise<Buffer>;
}): Promise<string> {
    const pages = buildModelPages(options.metadata);
    const pendingRemote: PendingRemoteRegion[] = [];

    for (const page of pages) {
        if (page.failureReason) {
            continue;
        }

        for (const region of page.regions) {
            if (region.label === "image") {
                region.finalContent = region.content;
                continue;
            }

            const verification = verifyModelRegionContent({
                markdown: region.content,
                label: region.label,
                config: options.verificationConfig,
            });
            mergeVerificationStats(options.stats, verification.stats);

            if (verification.stats.totalFlags === 0) {
                region.finalContent = region.content;
                continue;
            }

            region.finalContent = verification.markdown;
            if (isRemoteEligibleRegion(region) && options.requestVerify) {
                pendingRemote.push({
                    region,
                    localMarkedContent: verification.markdown,
                });
            }
        }
    }

    options.stats.remoteEligibleRegions = pendingRemote.length;
    if (pendingRemote.length === 0 || !options.requestVerify) {
        return renderModelPages(pages);
    }

    const apiKey = options.env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) {
        throw new TranscribeError(
            "MISSING_OPENROUTER_KEY",
            "transcribe-cli: --verify found flagged regions but OPENROUTER_API_KEY is missing. Create a key at https://openrouter.ai/keys and export it before retrying.",
        );
    }

    const cropRunner = options.cropRunner ?? cropRegionWithPython;
    const budgetedRegions = pendingRemote.slice(0, options.remoteConfig.max_regions);
    options.stats.remoteSkippedBudget = Math.max(0, pendingRemote.length - budgetedRegions.length);

    for (const pending of budgetedRegions) {
        try {
            const cropped = await cropRunner({
                packageRoot: options.packageRoot,
                sourcePath: options.metadata.source_path,
                pageIndex: pending.region.pageIndex,
                bbox: pending.region.bbox ?? [],
            });
            options.stats.remoteCalls += 1;
            const response = await requestRemoteVerification({
                apiKey,
                config: options.remoteConfig,
                prompt: buildRemotePrompt(pending.region.label),
                imageDataUri: `data:image/png;base64,${cropped.toString("base64")}`,
                fetchImpl: options.fetchImpl,
            });

            options.stats.remoteUsage.promptTokens += response.usage.promptTokens;
            options.stats.remoteUsage.completionTokens += response.usage.completionTokens;
            options.stats.remoteUsage.totalTokens += response.usage.totalTokens;
            options.stats.remoteUsage.costCredits += response.usage.costCredits;

            const remoteCandidate = normalizeRemoteContentForRegion(pending.region.label, response.content);
            const remoteVerification = verifyModelRegionContent({
                markdown: remoteCandidate,
                label: pending.region.label,
                config: options.verificationConfig,
            });

            if (remoteVerification.stats.totalFlags === 0) {
                pending.region.finalContent = `${buildRemoteSuccessComment(pending.region.label, options.remoteConfig.model)}\n${remoteCandidate}`;
                options.stats.remoteResolvedRegions += 1;
                continue;
            }

            pending.region.finalContent = `${buildDoubleFailureComment()}\n${pending.localMarkedContent}\n\n<!-- transcribe-cli: remote candidate via ${options.remoteConfig.model} -->\n${remoteVerification.markdown}`;
            options.stats.remoteFailedRegions += 1;
            continue;
        } catch (error) {
            pending.region.finalContent = `${buildDoubleFailureComment()}\n${pending.localMarkedContent}\n\n<!-- transcribe-cli: remote verification request failed: ${formatRemoteFailure(error)} -->`;
            options.stats.remoteFailedRegions += 1;
        }
    }

    return renderModelPages(pages);
}

function buildModelPages(metadata: BridgeMetadata): ModelPage[] {
    const pages: ModelPage[] = [];
    const successMap = new Map<number, BridgeRegionJson[]>();
    metadata.successful_pages.forEach((pageNumber, index) => {
        successMap.set(pageNumber, metadata.json_result[index] ?? []);
    });

    for (let pageNumber = 1; pageNumber <= metadata.total_pages; pageNumber += 1) {
        const failureReason = metadata.failed_pages[String(pageNumber)];
        if (failureReason) {
            pages.push({
                pageNumber,
                failureReason,
                regions: [],
            });
            continue;
        }

        const pageRegions = successMap.get(pageNumber)
            ?? (metadata.input_kind === "image" && pageNumber === 1 ? metadata.json_result[0] ?? [] : []);
        pages.push({
            pageNumber,
            regions: pageRegions.map((region, index) => createModelRegion(pageNumber, region, index)),
        });
    }

    return pages;
}

function createModelRegion(pageNumber: number, region: BridgeRegionJson, regionIndex: number): ModelRegion {
    return {
        pageNumber,
        pageIndex: pageNumber - 1,
        regionIndex,
        label: typeof region.label === "string" ? region.label : "text",
        content: typeof region.content === "string" ? region.content : "",
        bbox: Array.isArray(region.bbox_2d) && region.bbox_2d.length === 4 ? region.bbox_2d : null,
        imagePath: typeof region.image_path === "string" ? region.image_path : undefined,
        finalContent: typeof region.content === "string" ? region.content : "",
    };
}

function renderModelPages(pages: ModelPage[]): string {
    return pages
        .map((page) => renderModelPage(page))
        .join("\n\n---\n\n")
        .trimEnd();
}

function renderModelPage(page: ModelPage): string {
    if (page.failureReason) {
        return `<!-- transcribe-cli: page ${page.pageNumber} failed: ${page.failureReason} -->`;
    }

    return page.regions
        .map((region) => renderRegion(region))
        .filter((part) => part.length > 0)
        .join("\n\n");
}

function renderRegion(region: ModelRegion): string {
    if (region.label === "image") {
        return region.imagePath ? `![Image ${region.pageIndex}-${region.regionIndex}](${region.imagePath})` : "";
    }

    return region.finalContent.trim();
}

function isRemoteEligibleRegion(region: ModelRegion): boolean {
    return (region.label === "formula" || region.label === "table" || region.label === "text")
        && Array.isArray(region.bbox)
        && region.bbox.length === 4;
}

function normalizeRemoteContentForRegion(label: string, content: string): string {
    const trimmed = content.trim();
    if (label !== "formula") {
        return trimmed;
    }

    let normalized = trimmed;
    if ((normalized.startsWith("$$") && normalized.endsWith("$$")) || (normalized.startsWith("\\[") && normalized.endsWith("\\]"))) {
        normalized = normalized.slice(2, -2).trim();
    } else if (normalized.startsWith("$") && normalized.endsWith("$")) {
        normalized = normalized.slice(1, -1).trim();
    }

    return `$$\n${normalized}\n$$`;
}

function buildRemotePrompt(label: string): string {
    if (label === "formula") {
        return "Transcribe the mathematical expression as LaTeX, output only LaTeX no $ delimiters.";
    }

    if (label === "table") {
        return "Transcribe the table as a well-formed markdown table with a header row, separator row, and consistent column counts. Output only the table.";
    }

    return "Transcribe the text exactly as it appears. Output only the transcribed text, no prose commentary.";
}

function buildRemoteSuccessComment(label: string, model: string): string {
    return `<!-- transcribe-cli: ${label} replaced with remote verification via ${model} -->`;
}

function buildDoubleFailureComment(): string {
    return "<!-- transcribe-cli: region failed local and remote verification -->";
}

function formatRemoteFailure(error: unknown): string {
    if (error instanceof Error) {
        return sanitizeCommentText(error.message);
    }

    return "unknown error";
}

function mergeVerificationStats(target: PostProcessStats, source: { formulaFlags: number; tableFlags: number; textFlags: number; totalFlags: number }): void {
    target.formulaFlags += source.formulaFlags;
    target.tableFlags += source.tableFlags;
    target.textFlags += source.textFlags;
    target.totalFlags += source.totalFlags;
}

function createEmptyPostProcessStats(): PostProcessStats {
    return {
        formulaFlags: 0,
        tableFlags: 0,
        textFlags: 0,
        totalFlags: 0,
        mergedParagraphs: 0,
        mergedTables: 0,
        remoteEligibleRegions: 0,
        remoteCalls: 0,
        remoteResolvedRegions: 0,
        remoteFailedRegions: 0,
        remoteSkippedBudget: 0,
        remoteUsage: {
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            costCredits: 0,
        },
    };
}
