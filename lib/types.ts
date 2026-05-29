export type SupportedFormat = "pdf" | "csv";
export type PhaseGatedFormat = "url";
export type DetectedFormat = SupportedFormat | PhaseGatedFormat | "unknown";
export type FileSignature = "pdf" | "zip" | "ole" | "text" | "binary" | "unknown";

export interface FormatDetectionResult {
    format: DetectedFormat;
    extension: string | null;
    signature: FileSignature;
    reason?: string;
    /** When a file is unsupported, how the user can get it into a supported shape. */
    conversionHint?: string;
}

export interface TranscribeRequest {
    input: string;
    /** Override the default engine mode. Omitted means "use config default". */
    hybrid?: boolean;
    /** Emit structured JSON (page + bounding boxes) instead of markdown. */
    json?: boolean;
}

export interface CliExecutionResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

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
    /** Test seam: ensure the hybrid backend is up without spawning a real process. */
    ensureHybridServer?: HybridServerEnsure;
}

export interface PdfConvertOptions {
    inputPath: string;
    asJson: boolean;
    useHybrid: boolean;
    engine: EngineConfig;
    images: ImagesConfig;
    /** Directory where external figures (and the JSON sidecar) are written. */
    sidecarDir: string;
    /** URL of a running hybrid backend; required when useHybrid is true. */
    hybridUrl?: string;
    progressWriter?: (line: string) => void;
}

export interface ConvertOutcome {
    /** Markdown or JSON text destined for stdout. */
    output: string;
    figureCount: number;
}

export type PdfConverter = (options: PdfConvertOptions) => Promise<ConvertOutcome>;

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
    mode: "hybrid" | "native" | "deterministic";
    backend?: "reused" | "started";
    figureCount?: number;
    rows?: number;
    columns?: number;
}
