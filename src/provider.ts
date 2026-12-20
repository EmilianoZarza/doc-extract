import { z } from "zod";

export interface DocumentInput {
  /** Raw bytes of the PDF or image document. */
  buffer: Uint8Array | Buffer;
  /** MIME type such as `"application/pdf"`, `"image/png"`, or `"image/jpeg"`. */
  mimeType: string;
  /** Optional filename (used by mocks, logs, or diagnostics). */
  filename?: string;
}

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface ProviderExtractParams {
  file: DocumentInput;
  jsonSchema: Record<string, unknown>;
  instructions?: string;
  previousError?: string;
  /** 1-based attempt number (`1`, `2`, ...). */
  attempt: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ProviderExtractResult {
  /** Parsed object or raw JSON string returned by the provider. */
  raw: unknown;
  /** Identifier of the model that produced the result. */
  model: string;
  /** Optional token usage metadata for cost/latency tracking. */
  tokens?: TokenUsage;
}

export interface ExtractionProvider {
  readonly name: string;
  extract(params: ProviderExtractParams): Promise<ProviderExtractResult>;
}

/**
 * Converts a Zod schema into a JSON Schema object suitable for structured
 * output APIs. Removes the top-level `$schema` metadata key for broader
 * provider compatibility.
 */
export function zodToJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const generated = z.toJSONSchema(schema) as Record<string, unknown>;
  const { $schema: _ignored, ...rest } = generated;
  return rest;
}
