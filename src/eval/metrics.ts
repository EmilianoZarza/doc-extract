export interface ExactMatchOptions {
  /** Whether string comparisons should ignore case. Defaults to `false`. */
  caseInsensitive?: boolean;
  /** Whether string comparisons should trim leading/trailing whitespace. Defaults to `true`. */
  trim?: boolean;
  /** Absolute numeric tolerance for floating-point comparisons. Defaults to `0`. */
  numericTolerance?: number;
}

export interface FieldComparison {
  field: string;
  exact: boolean;
  stringSimilarity?: number;
  numericRelativeError?: number;
}

export interface FieldMetric {
  field: string;
  count: number;
  exactMatchCount: number;
  exactMatchRate: number;
  avgStringSimilarity?: number;
  avgNumericRelativeError?: number;
}

export interface DocumentEvalResult {
  id: string;
  ok: boolean;
  error?: string;
  latencyMs?: number;
  attempts?: number;
  confidence?: number;
  alertCount?: number;
  fields: FieldComparison[];
}

export interface EvalSummary {
  totalCases: number;
  succeededCases: number;
  failedCases: number;
  overallExactMatchRate: number;
  avgConfidence: number;
  avgLatencyMs: number;
  avgAttempts: number;
}

export interface EvalReport {
  summary: EvalSummary;
  fields: FieldMetric[];
  cases: DocumentEvalResult[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks deep equality between predicted and expected values with optional
 * string trimming, case-insensitivity, and numeric tolerance.
 */
export function exactMatch(
  predicted: unknown,
  expected: unknown,
  options: ExactMatchOptions = {},
): boolean {
  const caseInsensitive = options.caseInsensitive ?? false;
  const trim = options.trim ?? true;
  const numericTolerance = options.numericTolerance ?? 0;

  if (typeof predicted === "string" && typeof expected === "string") {
    const a = trim ? predicted.trim() : predicted;
    const b = trim ? expected.trim() : expected;
    return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
  }

  if (typeof predicted === "number" && typeof expected === "number") {
    if (Number.isNaN(predicted) && Number.isNaN(expected)) {
      return true;
    }
    if (!Number.isFinite(predicted) || !Number.isFinite(expected)) {
      return predicted === expected;
    }
    return Math.abs(predicted - expected) <= numericTolerance;
  }

  if (Array.isArray(predicted) && Array.isArray(expected)) {
    if (predicted.length !== expected.length) {
      return false;
    }
    for (let i = 0; i < expected.length; i++) {
      if (!exactMatch(predicted[i], expected[i], options)) {
        return false;
      }
    }
    return true;
  }

  if (isPlainObject(predicted) && isPlainObject(expected)) {
    const predictedKeys = Object.keys(predicted);
    const expectedKeys = Object.keys(expected);
    if (predictedKeys.length !== expectedKeys.length) {
      return false;
    }
    for (const key of expectedKeys) {
      if (!(key in predicted)) {
        return false;
      }
      if (!exactMatch(predicted[key], expected[key], options)) {
        return false;
      }
    }
    return true;
  }

  return Object.is(predicted, expected);
}

/**
 * Computes normalized Levenshtein similarity between two strings in `[0, 1]`.
 * Returns `1` for identical strings (including two empty strings).
 */
export function stringSimilarity(a: string, b: string): number {
  if (a === b) {
    return 1;
  }
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) {
    return 1;
  }

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const charA = a[i - 1];
    for (let j = 1; j <= b.length; j++) {
      const charB = b[j - 1];
      const cost = charA === charB ? 0 : 1;
      const deletion = (prev[j] ?? 0) + 1;
      const insertion = (curr[j - 1] ?? 0) + 1;
      const substitution = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(deletion, insertion, substitution);
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j] ?? 0;
    }
  }

  const distance = prev[b.length] ?? maxLen;
  return Math.max(0, Math.min(1, 1 - distance / maxLen));
}

/**
 * Computes relative numeric error `|predicted - expected| / |expected|`.
 * When `expected === 0`, returns `0` if `predicted === 0` else `1`.
 */
export function numericRelativeError(
  predicted: number,
  expected: number,
): number {
  if (expected === 0) {
    return predicted === 0 ? 0 : 1;
  }
  return Math.abs(predicted - expected) / Math.abs(expected);
}

function compareScalar(
  field: string,
  predicted: unknown,
  expected: unknown,
  options: ExactMatchOptions,
): FieldComparison {
  const exact = exactMatch(predicted, expected, options);
  const comparison: FieldComparison = { field, exact };

  if (typeof expected === "string") {
    const predStr = typeof predicted === "string" ? predicted : "";
    comparison.stringSimilarity = stringSimilarity(predStr, expected);
  } else if (typeof expected === "number") {
    comparison.numericRelativeError =
      typeof predicted === "number"
        ? numericRelativeError(predicted, expected)
        : 1;
  }

  return comparison;
}

function collectComparisons(
  predicted: Record<string, unknown>,
  expected: Record<string, unknown>,
  prefix: string,
  options: ExactMatchOptions,
  out: FieldComparison[],
): void {
  for (const [key, expVal] of Object.entries(expected)) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const predVal = predicted[key];

    if (Array.isArray(expVal)) {
      const predArr = Array.isArray(predVal) ? predVal : [];
      const hasObjectItems = expVal.some((item) => isPlainObject(item));

      if (hasObjectItems) {
        const count = Math.max(expVal.length, predArr.length);
        for (let i = 0; i < count; i++) {
          const expItem = expVal[i];
          const predItem = predArr[i];
          if (isPlainObject(expItem)) {
            const predObj = isPlainObject(predItem) ? predItem : {};
            for (const [subKey, subExp] of Object.entries(expItem)) {
              out.push(
                compareScalar(
                  `${fieldPath}.${subKey}`,
                  predObj[subKey],
                  subExp,
                  options,
                ),
              );
            }
          } else if (expItem !== undefined) {
            out.push(compareScalar(fieldPath, predItem, expItem, options));
          }
        }
      } else {
        out.push({
          field: fieldPath,
          exact: exactMatch(predVal, expVal, options),
        });
      }
    } else if (isPlainObject(expVal)) {
      const predObj = isPlainObject(predVal) ? predVal : {};
      collectComparisons(predObj, expVal, fieldPath, options, out);
    } else {
      out.push(compareScalar(fieldPath, predVal, expVal, options));
    }
  }
}

/**
 * Evaluates a predicted document object against an expected ground-truth object.
 * Object arrays (such as `items`) are grouped under `items.<subkey>` metrics.
 */
export function evaluateDocument(
  id: string,
  predicted: Record<string, unknown>,
  expected: Record<string, unknown>,
  options: ExactMatchOptions = {},
): DocumentEvalResult {
  const fields: FieldComparison[] = [];
  collectComparisons(predicted, expected, "", options, fields);
  return {
    id,
    ok: true,
    fields,
  };
}

interface FieldAccumulator {
  count: number;
  exactMatchCount: number;
  stringSimSum: number;
  stringSimCount: number;
  numErrSum: number;
  numErrCount: number;
}

/**
 * Aggregates per-document evaluation results into field-level and summary metrics.
 */
export function aggregateMetrics(results: readonly DocumentEvalResult[]): EvalReport {
  const accumulators = new Map<string, FieldAccumulator>();

  let succeededCases = 0;
  let failedCases = 0;
  let totalExact = 0;
  let totalFields = 0;
  let confidenceSum = 0;
  let confidenceCount = 0;
  let latencySum = 0;
  let latencyCount = 0;
  let attemptsSum = 0;
  let attemptsCount = 0;

  for (const result of results) {
    if (result.ok) {
      succeededCases++;
    } else {
      failedCases++;
    }

    if (result.confidence !== undefined) {
      confidenceSum += result.confidence;
      confidenceCount++;
    }
    if (result.latencyMs !== undefined) {
      latencySum += result.latencyMs;
      latencyCount++;
    }
    if (result.attempts !== undefined) {
      attemptsSum += result.attempts;
      attemptsCount++;
    }

    for (const field of result.fields) {
      totalFields++;
      if (field.exact) {
        totalExact++;
      }

      let acc = accumulators.get(field.field);
      if (!acc) {
        acc = {
          count: 0,
          exactMatchCount: 0,
          stringSimSum: 0,
          stringSimCount: 0,
          numErrSum: 0,
          numErrCount: 0,
        };
        accumulators.set(field.field, acc);
      }

      acc.count++;
      if (field.exact) {
        acc.exactMatchCount++;
      }
      if (field.stringSimilarity !== undefined) {
        acc.stringSimSum += field.stringSimilarity;
        acc.stringSimCount++;
      }
      if (field.numericRelativeError !== undefined) {
        acc.numErrSum += field.numericRelativeError;
        acc.numErrCount++;
      }
    }
  }

  const fields: FieldMetric[] = [];
  for (const [field, acc] of accumulators.entries()) {
    const metric: FieldMetric = {
      field,
      count: acc.count,
      exactMatchCount: acc.exactMatchCount,
      exactMatchRate: acc.count === 0 ? 0 : acc.exactMatchCount / acc.count,
    };
    if (acc.stringSimCount > 0) {
      metric.avgStringSimilarity = acc.stringSimSum / acc.stringSimCount;
    }
    if (acc.numErrCount > 0) {
      metric.avgNumericRelativeError = acc.numErrSum / acc.numErrCount;
    }
    fields.push(metric);
  }

  const summary: EvalSummary = {
    totalCases: results.length,
    succeededCases,
    failedCases,
    overallExactMatchRate: totalFields === 0 ? 0 : totalExact / totalFields,
    avgConfidence: confidenceCount === 0 ? 0 : confidenceSum / confidenceCount,
    avgLatencyMs: latencyCount === 0 ? 0 : latencySum / latencyCount,
    avgAttempts: attemptsCount === 0 ? 0 : attemptsSum / attemptsCount,
  };

  return {
    summary,
    fields,
    cases: [...results],
  };
}

function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * Formats an `EvalReport` as a concise Markdown summary and per-field table.
 */
export function formatEvalReportMarkdown(report: EvalReport): string {
  const { summary, fields } = report;
  const lines: string[] = [
    "### Evaluation Summary",
    "",
    `- **Cases:** ${summary.succeededCases}/${summary.totalCases} succeeded (${summary.failedCases} failed)`,
    `- **Overall Exact Match:** ${formatPercent(summary.overallExactMatchRate)}`,
    `- **Avg Confidence:** ${summary.avgConfidence.toFixed(1)}/100`,
    `- **Avg Attempts:** ${summary.avgAttempts.toFixed(2)}`,
    `- **Avg Latency:** ${summary.avgLatencyMs.toFixed(2)} ms`,
    "",
    "| Campo | Muestras | Exact Match | Similitud String | Error Rel. Num. |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];

  for (const field of fields) {
    const sim =
      field.avgStringSimilarity !== undefined
        ? formatPercent(field.avgStringSimilarity)
        : "—";
    const err =
      field.avgNumericRelativeError !== undefined
        ? formatPercent(field.avgNumericRelativeError)
        : "—";
    lines.push(
      `| \`${field.field}\` | ${field.count} | ${formatPercent(field.exactMatchRate)} | ${sim} | ${err} |`,
    );
  }

  return lines.join("\n");
}
