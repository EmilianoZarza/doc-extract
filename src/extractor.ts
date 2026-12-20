import { z } from "zod";
import {
  zodToJsonSchema,
  type DocumentInput,
  type ExtractionProvider,
  type TokenUsage,
} from "./provider.js";
import { calculateConfidence, type ScoringConfig } from "./scoring.js";
import type { ValidationAlert, Validator } from "./validators.js";

export interface ExtractorConfig {
  provider: ExtractionProvider;
  /** Number of retries after the initial attempt. Defaults to `2`. */
  maxRetries?: number;
  /** Optional default timeout in milliseconds passed to the provider. */
  timeoutMs?: number;
  /** Deterministic validators executed on every extracted document. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  validators?: readonly Validator<any>[];
  /** Custom confidence scoring weights. */
  scoring?: ScoringConfig;
}

export interface ExtractOptions<TSchema extends z.ZodType> {
  file: DocumentInput;
  schema: TSchema;
  instructions?: string;
  /** Additional validators executed for this extraction call only. */
  validators?: readonly Validator<z.infer<TSchema>>[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ExtractionMeta {
  provider: string;
  model: string;
  latencyMs: number;
  attempts: number;
  tokens?: TokenUsage;
}

export interface ExtractionResult<T> {
  data: T;
  confidence: number;
  alerts: ValidationAlert[];
  meta: ExtractionMeta;
}

export interface Extractor {
  extract<TSchema extends z.ZodType>(
    options: ExtractOptions<TSchema>,
  ): Promise<ExtractionResult<z.infer<TSchema>>>;
}

export class ExtractionError extends Error {
  readonly attempts: number;
  readonly validationIssues?: readonly z.core.$ZodIssue[];

  constructor(
    message: string,
    options: {
      attempts: number;
      cause?: unknown;
      validationIssues?: readonly z.core.$ZodIssue[];
    },
  ) {
    super(message, { cause: options.cause });
    this.name = "ExtractionError";
    this.attempts = options.attempts;
    this.validationIssues = options.validationIssues;
  }
}

const CODE_FENCE_REGEX = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

function parseRawOutput(raw: unknown): unknown {
  if (typeof raw !== "string") {
    return raw;
  }

  const trimmed = raw.trim();
  const fenceMatch = CODE_FENCE_REGEX.exec(trimmed);
  const candidate = fenceMatch ? (fenceMatch[1] ?? "").trim() : trimmed;
  return JSON.parse(candidate);
}

function formatZodIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path =
        issue.path.length > 0 ? issue.path.map(String).join(".") : "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

function accumulateTokens(
  total: TokenUsage | undefined,
  next: TokenUsage | undefined,
): TokenUsage | undefined {
  if (!next) {
    return total;
  }
  const merged: TokenUsage = total ? { ...total } : {};
  if (next.inputTokens !== undefined) {
    merged.inputTokens = (merged.inputTokens ?? 0) + next.inputTokens;
  }
  if (next.outputTokens !== undefined) {
    merged.outputTokens = (merged.outputTokens ?? 0) + next.outputTokens;
  }
  if (next.totalTokens !== undefined) {
    merged.totalTokens = (merged.totalTokens ?? 0) + next.totalTokens;
  }
  return Object.keys(merged).length > 0 ? merged : total;
}

function runValidators<T>(
  doc: T,
  validators: readonly Validator<T>[],
): ValidationAlert[] {
  const alerts: ValidationAlert[] = [];
  for (const validator of validators) {
    const result = validator(doc);
    if (!result) continue;
    if (Array.isArray(result)) {
      alerts.push(...result);
    } else {
      alerts.push(result);
    }
  }
  return alerts;
}

function toAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error("Extraction aborted.");
  err.name = "AbortError";
  return err;
}

/**
 * Creates a typed document extractor backed by any `ExtractionProvider`,
 * with Zod validation, configurable retries, deterministic business validators,
 * and confidence scoring.
 */
export function createExtractor(config: ExtractorConfig): Extractor {
  const maxRetries = Math.max(0, config.maxRetries ?? 2);
  const globalValidators = config.validators ?? [];

  return {
    async extract<TSchema extends z.ZodType>(
      options: ExtractOptions<TSchema>,
    ): Promise<ExtractionResult<z.infer<TSchema>>> {
      const startTime = performance.now();
      const jsonSchema = zodToJsonSchema(options.schema);
      const maxAttempts = 1 + maxRetries;
      const timeoutMs = options.timeoutMs ?? config.timeoutMs;

      let previousError: string | undefined;
      let lastCause: unknown;
      let lastIssues: readonly z.core.$ZodIssue[] | undefined;
      let accumulatedTokens: TokenUsage | undefined;
      let lastModel = config.provider.name;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (options.signal?.aborted) {
          throw toAbortError(options.signal);
        }

        let providerResult;
        try {
          providerResult = await config.provider.extract({
            file: options.file,
            jsonSchema,
            instructions: options.instructions,
            previousError,
            attempt,
            timeoutMs,
            signal: options.signal,
          });
        } catch (err) {
          if (options.signal?.aborted) {
            throw toAbortError(options.signal);
          }
          lastCause = err;
          lastIssues = undefined;
          previousError = err instanceof Error ? err.message : String(err);
          continue;
        }

        lastModel = providerResult.model;
        accumulatedTokens = accumulateTokens(
          accumulatedTokens,
          providerResult.tokens,
        );

        let parsed: unknown;
        try {
          parsed = parseRawOutput(providerResult.raw);
        } catch (err) {
          lastCause = err;
          lastIssues = undefined;
          const message = err instanceof Error ? err.message : String(err);
          previousError = `Invalid JSON output: ${message}`;
          continue;
        }

        const validation = options.schema.safeParse(parsed);
        if (!validation.success) {
          lastCause = validation.error;
          lastIssues = validation.error.issues;
          previousError = `Schema validation failed: ${formatZodIssues(validation.error.issues)}`;
          continue;
        }

        const data = validation.data;
        const combinedValidators = [
          ...globalValidators,
          ...(options.validators ?? []),
        ] as readonly Validator<z.infer<TSchema>>[];

        const alerts = runValidators(data, combinedValidators);
        const confidence = calculateConfidence(
          { alerts, attempts: attempt, maxRetries },
          config.scoring,
        );
        const latencyMs = Math.max(0, performance.now() - startTime);

        const meta: ExtractionMeta = {
          provider: config.provider.name,
          model: lastModel,
          latencyMs: Number(latencyMs.toFixed(2)),
          attempts: attempt,
        };
        if (accumulatedTokens) {
          meta.tokens = accumulatedTokens;
        }

        return {
          data,
          confidence,
          alerts,
          meta,
        };
      }

      throw new ExtractionError(
        `Document extraction failed after ${maxAttempts} attempt(s): ${previousError ?? "unknown error"}`,
        {
          attempts: maxAttempts,
          cause: lastCause,
          validationIssues: lastIssues,
        },
      );
    },
  };
}
