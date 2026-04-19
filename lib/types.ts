export type SupportedFormat = "docx" | "xlsx" | "hwp" | "hwpx" | "image" | "pdf";
export type PhaseGatedFormat = "url";
export type DetectedFormat = SupportedFormat | PhaseGatedFormat | "unknown";
export type FileSignature = "zip" | "ole" | "pdf" | "png" | "jpeg" | "gif" | "tiff" | "bmp" | "webp" | "unknown";

export interface FormatDetectionResult {
    format: DetectedFormat;
    extension: string | null;
    signature: FileSignature;
    reason?: string;
}

export interface TranscribeRequest {
    input: string;
    verify?: boolean;
}

export interface VerificationConfig {
    formula_render: boolean;
    table_structure: boolean;
    text_heuristics: boolean;
    long_text_min_chars: number;
}

export interface ClassifyConfig {
    enabled: boolean;
    math_density_threshold: number;
}

export interface RemoteVerifyConfig {
    provider: "openrouter";
    model: string;
    max_regions: number;
    timeout_ms: number;
}

export interface CliExecutionResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

export interface RunCliOptions {
    argv: string[];
    stdin?: NodeJS.ReadableStream;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    packageRoot?: string;
    now?: () => number;
    commandRunner?: CommandRunner;
    bridgeRunner?: BridgeRunner;
    bridgeProgressWriter?: (line: string) => void;
    fetchImpl?: typeof fetch;
    cropRunner?: RegionCropRunner;
}

export interface CommandResult {
    stdout: string;
    stderr: string;
    exitCode: number;
}

export type CommandRunner = (command: string, args: string[]) => Promise<CommandResult>;

export interface BackendConfig {
    provider: "omlx";
    api_host: string;
    api_port: number;
    api_path: string;
    model: string;
}

export interface BridgeRunOptions {
    pythonPath: string;
    bridgePath: string;
    inputPath: string;
    backend: BackendConfig;
    pageNumbers?: number[];
    onProgressLine?: (line: string) => void;
}

export type BridgeRunner = (options: BridgeRunOptions) => Promise<CommandResult>;

export interface BridgeRunResult {
    markdown: string;
    stderr: string;
    jsonPath?: string;
    pdfRouting?: PdfRoutingInfo;
}

export interface PdfRoutingInfo {
    pdfType: "TextBased" | "Scanned" | "ImageBased" | "Mixed";
    classifyTimeMs: number;
    nativePages: number;
    ocrPages: number;
    mathEscalatedPages: number;
}

export interface BridgeRegionJson {
    index?: number;
    label?: string;
    content?: string;
    bbox_2d?: number[] | null;
    image_path?: string;
}

export interface BridgeMetadata {
    input_kind: "image" | "pdf";
    source_path: string;
    total_pages: number;
    successful_pages: number[];
    failed_pages: Record<string, string>;
    json_result: BridgeRegionJson[][];
}

export interface VerificationStats {
    formulaFlags: number;
    tableFlags: number;
    textFlags: number;
    totalFlags: number;
}

export interface RemoteUsage {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costCredits: number;
}

export interface PostProcessStats extends VerificationStats {
    mergedParagraphs: number;
    mergedTables: number;
    remoteEligibleRegions: number;
    remoteCalls: number;
    remoteResolvedRegions: number;
    remoteFailedRegions: number;
    remoteSkippedBudget: number;
    remoteUsage: RemoteUsage;
}

export interface RegionCropOptions {
    packageRoot: string;
    sourcePath: string;
    pageIndex: number;
    bbox: number[];
}

export type RegionCropRunner = (options: RegionCropOptions) => Promise<Buffer>;
