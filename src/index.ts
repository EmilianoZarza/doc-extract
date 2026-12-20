export {
  zodToJsonSchema,
  type DocumentInput,
  type ExtractionProvider,
  type ProviderExtractParams,
  type ProviderExtractResult,
  type TokenUsage,
} from "./provider.js";

export {
  createExtractor,
  ExtractionError,
  type ExtractionMeta,
  type ExtractionResult,
  type ExtractOptions,
  type Extractor,
  type ExtractorConfig,
} from "./extractor.js";

export {
  mockProvider,
  type MockProviderOptions,
} from "./providers/mock.js";

export {
  geminiProvider,
  type GeminiClientLike,
  type GeminiGenerateContentRequestLike,
  type GeminiGenerateContentResponseLike,
  type GeminiProviderOptions,
  type GeminiUsageMetadataLike,
} from "./providers/gemini.js";

export {
  checkLineItemTotals,
  cuitValidator,
  isoDateValidator,
  isValidCuit,
  isValidIsoDate,
  normalizeCuit,
  normalizeIsoDate,
  validateCuit,
  validateIsoDate,
  type AlertSeverity,
  type LineItemCheckOptions,
  type LineItemLike,
  type ValidationAlert,
  type Validator,
  type ValidatorResult,
} from "./validators.js";

export {
  calculateConfidence,
  summarizeConfidence,
  type ConfidenceLevel,
  type ScoringConfig,
  type ScoringInput,
} from "./scoring.js";

export {
  aggregateMetrics,
  evaluateDocument,
  exactMatch,
  formatEvalReportMarkdown,
  numericRelativeError,
  stringSimilarity,
  type DocumentEvalResult,
  type EvalReport,
  type EvalSummary,
  type ExactMatchOptions,
  type FieldComparison,
  type FieldMetric,
} from "./eval/metrics.js";

export {
  runEvalSuite,
  type EvalCase,
  type RunEvalOptions,
} from "./eval/runner.js";
