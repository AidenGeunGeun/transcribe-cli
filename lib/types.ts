export type SupportedFormat = "pdf" | "csv" | "hwp" | "hwpx" | "hwpml" | "docx" | "xls" | "xlsx";
export type PhaseGatedFormat = "url";
export type DetectedFormat = SupportedFormat | PhaseGatedFormat | "unknown";
export type FileSignature = "pdf" | "zip" | "ole" | "text" | "binary" | "unknown";

/** Engine identifiers surfaced in the receipt. Stable values; agents may branch on them. */
export type EngineName = "opendataloader" | "kordoc" | "builtin-csv";

/** Formats dispatched to the kordoc engine. */
export const KORDOC_FORMATS: ReadonlySet<SupportedFormat> = new Set(["hwp", "hwpx", "hwpml", "docx", "xls", "xlsx"]);

export interface FormatDetectionResult {
    format: DetectedFormat;
    extension: string | null;
    signature: FileSignature;
    reason?: string;
    /** When a file is unsupported, how the user can get it into a supported shape. */
    conversionHint?: string;
}

/**
 * The agent request: the input path is the only meaningful processing field.
 * (Engine behavior is config + the --no-hybrid escape-hatch flag, never request fields.)
 */
export interface TranscribeRequest {
    input: string;
}

export interface CliExecutionResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/** A warning surfaced in the receipt (normalized from whatever the engine reports). */
export interface ReceiptWarning {
    code?: string;
    message: string;
    page?: number;
}

/** Paths to the artifacts written for one conversion. */
export interface ReceiptArtifacts {
    markdown: string;
    json: string;
    /** Present when extracted figures/images were written to a sidecar directory. */
    images?: string;
}

/**
 * The success receipt printed to stdout. The top-level shape is identical for every
 * engine; engine-specific richness lives inside the written JSON artifact.
 */
export interface SuccessReceipt {
    success: true;
    format: SupportedFormat;
    engine: EngineName;
    /** "ok", or "degraded" when the parse succeeded but content is partial/low-fidelity. */
    status: "ok" | "degraded";
    input: string;
    outputDir: string;
    artifacts: ReceiptArtifacts;
    /** Whatever the engine exposes (title, author, pageCount, rows, ...). May be sparse, never absent. */
    metadata: Record<string, unknown>;
    warnings: ReceiptWarning[];
    elapsedMs: number;
}

/** The failure receipt printed to stdout (exit code is nonzero). */
export interface FailureReceipt {
    success: false;
    error: {
        code: string;
        message: string;
    };
}

export type Receipt = SuccessReceipt | FailureReceipt;

export interface EngineConfig {
    /** opendataloader hybrid backend: "docling-fast" (default heavy mode) or "off". */
    hybrid: string;
    /** "auto" (escalate complex pages only) or "full" (all pages to backend; required for enrichment). */
    hybridMode: string;
    /** Host the auto-managed hybrid backend binds to / is reached at. */
    host: string;
    /** Port the auto-managed hybrid backend listens on. */
    port: number;
    /** How long to wait for a freshly started backend to become healthy (models load on first run). */
    startupTimeoutMs: number;
    /** Per-conversion request timeout passed to the engine. 0 = no timeout. */
    requestTimeoutMs: number;
    /** Allow the Java native pipeline to take over if the hybrid backend errors mid-convert. */
    hybridFallback: boolean;
    /** Start the backend with LaTeX formula enrichment. Off in the engine by default, so we enable it. */
    enrichFormula: boolean;
    /** Start the backend with AI figure/chart descriptions (VLM, slower). Off by default. */
    enrichPictureDescription: boolean;
    /** Force full-page OCR on every page, even ones with embedded text. Off by default
     * (the backend already OCRs scanned/image pages); useful for bad text layers. */
    forceOcr: boolean;
    /** OCR language hint passed to the backend (e.g. "en" or "ko,en"). Undefined = backend default. */
    ocrLang?: string;
    /** Accelerator device for the backend models: "cpu", "auto", "mps", "cuda", "xpu".
     * Default "cpu": on Apple Silicon the engine's "auto" picks MPS, which measured slower than CPU
     * for typical documents (and OCR is CPU-bound regardless). */
    device: string;
}

export interface ImagesConfig {
    /** "external" saves figures alongside; "embedded" inlines base64; "off" drops them. */
    output: "external" | "embedded" | "off";
    format: "png" | "jpeg";
}

export interface TranscribeConfig {
    engine: EngineConfig;
    images: ImagesConfig;
}

export interface LoadedTranscribeConfig {
    configPath: string;
    config: TranscribeConfig;
    exists: boolean;
}

export interface RunCliOptions {
    argv: string[];
    stdin?: NodeJS.ReadableStream;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    packageRoot?: string;
    now?: () => number;
    /** Live progress sink (e.g. "starting backend...") written to stderr by the entrypoint. */
    progressWriter?: (line: string) => void;
    /** Test seam: convert a PDF without touching the real engine. */
    convertPdf?: PdfConverter;
    /** Test seam: parse a kordoc-routed document without touching the real engine. */
    convertKordoc?: KordocConverter;
    /** Test seam: ensure the hybrid backend is up without spawning a real process. */
    ensureHybridServer?: HybridServerEnsure;
}

export interface PdfConvertOptions {
    inputPath: string;
    /** Input file stem; artifacts are written as <stem>.md / <stem>.json. */
    stem: string;
    /** Per-run output directory the artifacts are written into. */
    outputDir: string;
    useHybrid: boolean;
    engine: EngineConfig;
    images: ImagesConfig;
    /** Directory where external figures are written (inside outputDir). */
    sidecarDir: string;
    /** URL of a running hybrid backend; required when useHybrid is true. */
    hybridUrl?: string;
    progressWriter?: (line: string) => void;
}

export interface PdfConvertOutcome {
    markdownPath: string;
    jsonPath: string;
    figureCount: number;
    /** Best-effort document metadata extracted from the engine's JSON output. */
    metadata: Record<string, unknown>;
}

export type PdfConverter = (options: PdfConvertOptions) => Promise<PdfConvertOutcome>;

export interface KordocConvertOptions {
    inputPath: string;
    buffer: Buffer;
    format: SupportedFormat;
}

export interface KordocImage {
    filename: string;
    data: Uint8Array;
}

export interface KordocOutcome {
    markdown: string;
    /** Structured rendering destined for the JSON artifact (blocks, outline, metadata, warnings). */
    structured: Record<string, unknown>;
    metadata: Record<string, unknown>;
    warnings: ReceiptWarning[];
    /** True when the parse succeeded but the content is partial/low-fidelity. */
    degraded: boolean;
    images: KordocImage[];
}

export type KordocConverter = (options: KordocConvertOptions) => Promise<KordocOutcome>;

export interface HybridServerEnsureOptions {
    engine: EngineConfig;
    packageRoot: string;
    env: NodeJS.ProcessEnv;
    progressWriter?: (line: string) => void;
}

export interface HybridServerStatus {
    url: string;
    state: "reused" | "started";
}

export type HybridServerEnsure = (options: HybridServerEnsureOptions) => Promise<HybridServerStatus>;

export interface MeterStats {
    format: SupportedFormat;
    engine: EngineName;
    mode?: "hybrid" | "native" | "deterministic";
    backend?: "reused" | "started";
    figureCount?: number;
    rows?: number;
    columns?: number;
}
