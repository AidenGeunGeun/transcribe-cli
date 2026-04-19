import { TranscribeError } from "./errors.js";
import type { RemoteUsage, RemoteVerifyConfig } from "./types.js";

export interface RemoteVerifyRequest {
    apiKey: string;
    config: RemoteVerifyConfig;
    prompt: string;
    imageDataUri: string;
    fetchImpl?: typeof fetch;
}

export interface RemoteVerifyResponse {
    content: string;
    usage: RemoteUsage;
}

export async function requestRemoteVerification(request: RemoteVerifyRequest): Promise<RemoteVerifyResponse> {
    const fetchImpl = request.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.config.timeout_ms);

    try {
        const response = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${request.apiKey}`,
                "Content-Type": "application/json",
                "HTTP-Referer": "https://github.com/AidenGeunGeun/agent-tools",
                "X-OpenRouter-Title": "transcribe-cli",
            },
            body: JSON.stringify({
                model: request.config.model,
                temperature: 0,
                messages: [
                    {
                        role: "user",
                        content: [
                            {
                                type: "text",
                                text: request.prompt,
                            },
                            {
                                type: "image_url",
                                image_url: {
                                    url: request.imageDataUri,
                                },
                            },
                        ],
                    },
                ],
            }),
            signal: controller.signal,
        });

        if (!response.ok) {
            const body = await response.text().catch(() => "");
            throw new TranscribeError(
                "REMOTE_VERIFY_FAILED",
                `transcribe-cli: OpenRouter verification failed with ${response.status} ${response.statusText}${body ? ` - ${body}` : ""}`,
            );
        }

        const payload = await response.json() as Record<string, unknown>;
        return {
            content: readResponseContent(payload),
            usage: readUsage(payload),
        };
    } catch (error) {
        if (error instanceof TranscribeError) {
            throw error;
        }

        if (error instanceof Error && error.name === "AbortError") {
            throw new TranscribeError(
                "REMOTE_VERIFY_FAILED",
                `transcribe-cli: OpenRouter verification timed out after ${formatTimeout(request.config.timeout_ms)}.`,
            );
        }

        throw new TranscribeError(
            "REMOTE_VERIFY_FAILED",
            `transcribe-cli: OpenRouter verification failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
    } finally {
        clearTimeout(timeout);
    }
}

function readResponseContent(payload: Record<string, unknown>): string {
    const choices = payload.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
        throw new TranscribeError("REMOTE_VERIFY_FAILED", "transcribe-cli: OpenRouter verification returned no choices.");
    }

    const firstChoice = choices[0];
    if (!firstChoice || typeof firstChoice !== "object" || Array.isArray(firstChoice)) {
        throw new TranscribeError("REMOTE_VERIFY_FAILED", "transcribe-cli: OpenRouter verification returned an invalid choice payload.");
    }

    const message = (firstChoice as { message?: unknown }).message;
    if (!message || typeof message !== "object" || Array.isArray(message)) {
        throw new TranscribeError("REMOTE_VERIFY_FAILED", "transcribe-cli: OpenRouter verification returned no assistant message.");
    }

    const content = (message as { content?: unknown }).content;
    if (typeof content === "string") {
        return content.trim();
    }

    if (Array.isArray(content)) {
        const text = content
            .map((part) => {
                if (!part || typeof part !== "object" || Array.isArray(part)) {
                    return "";
                }
                const textPart = (part as { text?: unknown; type?: unknown }).text;
                return typeof textPart === "string" ? textPart : "";
            })
            .join("")
            .trim();
        if (text.length > 0) {
            return text;
        }
    }

    throw new TranscribeError("REMOTE_VERIFY_FAILED", "transcribe-cli: OpenRouter verification returned an empty assistant message.");
}

function readUsage(payload: Record<string, unknown>): RemoteUsage {
    const usage = payload.usage;
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) {
        return emptyUsage();
    }

    const record = usage as Record<string, unknown>;
    const promptTokens = asNumber(record.prompt_tokens);
    const completionTokens = asNumber(record.completion_tokens);
    const totalTokens = asNumber(record.total_tokens) || promptTokens + completionTokens;
    const costCredits = asNumber(record.cost);

    return {
        promptTokens,
        completionTokens,
        totalTokens,
        costCredits,
    };
}

function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function emptyUsage(): RemoteUsage {
    return {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        costCredits: 0,
    };
}

function formatTimeout(timeoutMs: number): string {
    if (timeoutMs % 1000 === 0) {
        return `${timeoutMs / 1000}s`;
    }

    return `${timeoutMs}ms`;
}
