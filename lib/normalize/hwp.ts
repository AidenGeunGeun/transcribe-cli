import { TranscribeError, toTranscribeError } from "../errors.js";

export async function transcribeHwp(filePath: string): Promise<string> {
    try {
        const kordoc = await import("kordoc");
        const result = await kordoc.parse(filePath);

        if (!result.success) {
            throw new TranscribeError(
                "KORDOC_FAILED",
                `transcribe-cli: kordoc could not parse the HWP/HWPX file: ${result.error}`,
            );
        }

        return result.markdown.replace(/\r\n/g, "\n").trimEnd();
    } catch (error) {
        if (error instanceof Error && /Cannot find package 'kordoc'/.test(error.message)) {
            throw new TranscribeError(
                "MISSING_KORDOC",
                "transcribe-cli: kordoc is missing from this repo. Run `npm install` in the transcribe-cli directory.",
            );
        }

        throw toTranscribeError(error, "KORDOC_FAILED");
    }
}
