import type {
  ExtractionProvider,
  ProviderExtractParams,
  ProviderExtractResult,
  TokenUsage,
} from "../provider.js";

export interface GeminiUsageMetadataLike {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiGenerateContentResponseLike {
  text?: string;
  usageMetadata?: GeminiUsageMetadataLike;
}

export interface GeminiGenerateContentRequestLike {
  model: string;
  contents: unknown;
  config?: {
    responseMimeType?: string;
    responseJsonSchema?: unknown;
    temperature?: number;
    systemInstruction?: string;
    abortSignal?: AbortSignal;
  };
}

/**
 * Minimal structural interface for the `@google/genai` client so tests can
 * inject a fake client without making network calls.
 */
export interface GeminiClientLike {
  models: {
    generateContent(
      request: GeminiGenerateContentRequestLike,
    ): Promise<GeminiGenerateContentResponseLike>;
  };
}

export interface GeminiProviderOptions {
  /** Gemini API key. */
  apiKey: string;
  /** Model identifier. Defaults to `"gemini-2.5-flash"`. */
  model?: string;
  /** Default request timeout in milliseconds. Defaults to `30000`. */
  timeoutMs?: number;
  /** Sampling temperature. Defaults to `0` for deterministic extraction. */
  temperature?: number;
  /** Optional system instruction passed to Gemini. */
  systemInstruction?: string;
  /** Optional injected client (useful for unit tests). */
  client?: GeminiClientLike;
}

const DEFAULT_MODEL = "gemini-2.5-flash";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_TEMPERATURE = 0;

function toBase64(data: Uint8Array | Buffer): string {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
    "base64",
  );
}

function buildPrompt(params: ProviderExtractParams): string {
  const parts: string[] = [
    "Extract all structured fields from the attached document and return ONLY valid JSON conforming to the provided JSON Schema.",
  ];

  if (params.instructions) {
    parts.push(`Instructions:\n${params.instructions}`);
  }

  if (params.previousError) {
    parts.push(
      `The previous extraction attempt (#${params.attempt - 1}) failed validation with the following error. Fix the output strictly:\n${params.previousError}`,
    );
  }

  return parts.join("\n\n");
}

function mapTokens(
  usage?: GeminiUsageMetadataLike,
): TokenUsage | undefined {
  if (!usage) {
    return undefined;
  }
  const tokens: TokenUsage = {};
  if (usage.promptTokenCount !== undefined) {
    tokens.inputTokens = usage.promptTokenCount;
  }
  if (usage.candidatesTokenCount !== undefined) {
    tokens.outputTokens = usage.candidatesTokenCount;
  }
  if (usage.totalTokenCount !== undefined) {
    tokens.totalTokens = usage.totalTokenCount;
  }
  return Object.keys(tokens).length > 0 ? tokens : undefined;
}

async function loadGeminiClient(apiKey: string): Promise<GeminiClientLike> {
  let mod: { GoogleGenAI?: new (opts: { apiKey: string }) => GeminiClientLike };
  try {
    mod = (await import("@google/genai")) as typeof mod;
  } catch (cause) {
    throw new Error(
      'Optional peer dependency "@google/genai" is not installed. Install it with `npm install @google/genai` to use geminiProvider.',
      { cause },
    );
  }

  if (typeof mod.GoogleGenAI !== "function") {
    throw new Error(
      'Could not find GoogleGenAI constructor in "@google/genai". Ensure a compatible version (>=1.0.0) is installed.',
    );
  }

  return new mod.GoogleGenAI({ apiKey });
}

function createLinkedAbortController(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): {
  controller: AbortController;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(
      externalSignal?.reason ?? new Error("Gemini extraction aborted."),
    );
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new Error(`Gemini extraction timed out after ${timeoutMs}ms.`),
    );
  }, timeoutMs);

  return {
    controller,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

/**
 * Gemini extraction provider using `@google/genai` with JSON structured output
 * and configurable timeout enforcement.
 *
 * `@google/genai` is loaded lazily so consumers who only use other providers
 * do not need to install it.
 */
export function geminiProvider(
  options: GeminiProviderOptions,
): ExtractionProvider {
  const model = options.model ?? DEFAULT_MODEL;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const temperature = options.temperature ?? DEFAULT_TEMPERATURE;

  let cachedClient: GeminiClientLike | undefined = options.client;

  return {
    name: "gemini",
    async extract(params: ProviderExtractParams): Promise<ProviderExtractResult> {
      const timeoutMs = params.timeoutMs ?? defaultTimeoutMs;

      if (!cachedClient) {
        if (!options.apiKey) {
          throw new Error(
            "geminiProvider requires a non-empty `apiKey` when no `client` is injected.",
          );
        }
        cachedClient = await loadGeminiClient(options.apiKey);
      }

      const linked = createLinkedAbortController(timeoutMs, params.signal);

      try {
        if (linked.controller.signal.aborted) {
          throw linked.controller.signal.reason instanceof Error
            ? linked.controller.signal.reason
            : new Error("Gemini extraction aborted.");
        }

        const prompt = buildPrompt(params);
        const contents = [
          {
            inlineData: {
              data: toBase64(params.file.buffer),
              mimeType: params.file.mimeType,
            },
          },
          prompt,
        ];

        const request: GeminiGenerateContentRequestLike = {
          model,
          contents,
          config: {
            responseMimeType: "application/json",
            responseJsonSchema: params.jsonSchema,
            temperature,
            ...(options.systemInstruction !== undefined
              ? { systemInstruction: options.systemInstruction }
              : {}),
            abortSignal: linked.controller.signal,
          },
        };

        const timeoutPromise = new Promise<never>((_, reject) => {
          const onAbort = () => {
            if (linked.didTimeout()) {
              reject(
                new Error(`Gemini extraction timed out after ${timeoutMs}ms.`),
              );
            } else {
              reject(
                linked.controller.signal.reason instanceof Error
                  ? linked.controller.signal.reason
                  : new Error("Gemini extraction aborted."),
              );
            }
          };

          if (linked.controller.signal.aborted) {
            onAbort();
          } else {
            linked.controller.signal.addEventListener("abort", onAbort, {
              once: true,
            });
          }
        });

        const response = await Promise.race([
          cachedClient.models.generateContent(request),
          timeoutPromise,
        ]);

        const tokens = mapTokens(response.usageMetadata);
        const result: ProviderExtractResult = {
          raw: response.text ?? "",
          model,
        };
        if (tokens) {
          result.tokens = tokens;
        }
        return result;
      } finally {
        linked.cleanup();
      }
    },
  };
}
