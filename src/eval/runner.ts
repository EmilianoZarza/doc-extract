import { z } from "zod";
import type { Extractor } from "../extractor.js";
import type { DocumentInput } from "../provider.js";
import type { Validator } from "../validators.js";
import {
  aggregateMetrics,
  evaluateDocument,
  type DocumentEvalResult,
  type EvalReport,
  type ExactMatchOptions,
} from "./metrics.js";

export interface EvalCase<TSchema extends z.ZodType> {
  id: string;
  file: DocumentInput;
  expected: z.infer<TSchema>;
  instructions?: string;
}

export interface RunEvalOptions<TSchema extends z.ZodType> {
  extractor: Extractor;
  schema: TSchema;
  cases: readonly EvalCase<TSchema>[];
  instructions?: string;
  validators?: readonly Validator<z.infer<TSchema>>[];
  matchOptions?: ExactMatchOptions;
}

function toRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/**
 * Runs an extraction evaluation suite across a dataset of labeled cases and
 * returns aggregated per-field and summary metrics.
 *
 * Extraction failures are recorded as failed cases rather than aborting the run.
 */
export async function runEvalSuite<TSchema extends z.ZodType>(
  options: RunEvalOptions<TSchema>,
): Promise<EvalReport> {
  const results: DocumentEvalResult[] = [];

  for (const testCase of options.cases) {
    try {
      const extraction = await options.extractor.extract({
        file: testCase.file,
        schema: options.schema,
        instructions: testCase.instructions ?? options.instructions,
        validators: options.validators,
      });

      const compared = evaluateDocument(
        testCase.id,
        toRecord(extraction.data),
        toRecord(testCase.expected),
        options.matchOptions,
      );

      results.push({
        ...compared,
        ok: true,
        latencyMs: extraction.meta.latencyMs,
        attempts: extraction.meta.attempts,
        confidence: extraction.confidence,
        alertCount: extraction.alerts.length,
      });
    } catch (err) {
      results.push({
        id: testCase.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        fields: [],
      });
    }
  }

  return aggregateMetrics(results);
}
