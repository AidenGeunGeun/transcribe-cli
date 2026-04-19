export class TranscribeError extends Error {
    public readonly code: string;
    public readonly exitCode: number;

    public constructor(code: string, message: string, exitCode = 1) {
        super(message);
        this.code = code;
        this.exitCode = exitCode;
        this.name = "TranscribeError";
    }
}

export function toTranscribeError(error: unknown, fallbackCode = "RUNTIME_FAILURE"): TranscribeError {
    if (error instanceof TranscribeError) {
        return error;
    }

    if (error instanceof Error) {
        return new TranscribeError(fallbackCode, `transcribe-cli: ${error.message}`);
    }

    return new TranscribeError(fallbackCode, "transcribe-cli: an unexpected error occurred.");
}
