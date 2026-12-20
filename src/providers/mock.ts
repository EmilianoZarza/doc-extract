import type {
  ExtractionProvider,
  ProviderExtractParams,
  ProviderExtractResult,
  TokenUsage,
} from "../provider.js";

export interface MockProviderOptions {
  /** Dynamic responder callback invoked on each extraction attempt. */
  responder?: (params: ProviderExtractParams) => unknown | Promise<unknown>;
  /** Deterministic mapping from `file.filename` to raw response (or Error). */
  byFilename?: Record<string, unknown>;
  /** Sequential queue of responses (or Errors). Clamps to the last item once exhausted. */
  responses?: readonly unknown[];
  /** Single static response returned on every call. */
  response?: unknown;
  /** Error always thrown when extracting (if no higher-priority rule matches). */
  error?: Error;
  /** Model name reported in `meta.model`. Defaults to `"mock-v1"`. */
  model?: string;
  /** Artificial delay in milliseconds. Respects `timeoutMs` and `signal`. */
  delayMs?: number;
  /** Optional token usage metadata reported on each call. */
  tokens?: TokenUsage;
  /** Optional spy callback invoked before resolving/rejecting each call. */
  onCall?: (params: ProviderExtractParams) => void;
}

function createAbortError(message = "Operation aborted."): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function sleepWithAbort(
  delayMs: number,
  timeoutMs?: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : createAbortError("Mock extraction aborted."),
    );
  }

  const effectiveTimeout =
    timeoutMs !== undefined && timeoutMs > 0 ? timeoutMs : undefined;

  if (delayMs <= 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(delayTimer);
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
      }
      signal?.removeEventListener("abort", onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      fail(
        signal?.reason instanceof Error
          ? signal.reason
          : createAbortError("Mock extraction aborted."),
      );
    };

    const delayTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, delayMs);

    const timeoutTimer =
      effectiveTimeout !== undefined
        ? setTimeout(() => {
            fail(
              new Error(`Mock extraction timed out after ${effectiveTimeout}ms.`),
            );
          }, effectiveTimeout)
        : undefined;

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Deterministic extraction provider for unit tests and local evaluation runs
 * without network calls or token spend.
 */
export function mockProvider(
  options: MockProviderOptions = {},
): ExtractionProvider {
  const model = options.model ?? "mock-v1";
  const delayMs = options.delayMs ?? 0;
  let callIndex = 0;

  return {
    name: "mock",
    async extract(params: ProviderExtractParams): Promise<ProviderExtractResult> {
      options.onCall?.(params);

      await sleepWithAbort(delayMs, params.timeoutMs, params.signal);

      let raw: unknown;

      if (options.responder) {
        raw = await options.responder(params);
      } else if (
        options.byFilename &&
        params.file.filename !== undefined &&
        Object.prototype.hasOwnProperty.call(
          options.byFilename,
          params.file.filename,
        )
      ) {
        raw = options.byFilename[params.file.filename];
      } else if (options.responses && options.responses.length > 0) {
        const idx = Math.min(callIndex, options.responses.length - 1);
        callIndex++;
        raw = options.responses[idx];
      } else if (options.error) {
        throw options.error;
      } else if (Object.prototype.hasOwnProperty.call(options, "response")) {
        raw = options.response;
      } else {
        throw new Error(
          "mockProvider has no configured response. Provide responder, byFilename, responses, response, or error.",
        );
      }

      if (raw instanceof Error) {
        throw raw;
      }

      const result: ProviderExtractResult = {
        raw,
        model,
      };
      if (options.tokens) {
        result.tokens = { ...options.tokens };
      }
      return result;
    },
  };
}
