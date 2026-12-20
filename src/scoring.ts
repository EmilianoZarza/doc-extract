import type { ValidationAlert } from "./validators.js";

export type ConfidenceLevel = "high" | "medium" | "low";

export interface ScoringConfig {
  /** Starting score before penalties. Defaults to `100`. */
  baseScore?: number;
  /** Penalty applied per retry attempt (`attempts - 1`). Defaults to `12`. */
  retryPenalty?: number;
  /** Penalty applied per `error` alert. Defaults to `25`. */
  errorPenalty?: number;
  /** Penalty applied per `warning` alert. Defaults to `10`. */
  warningPenalty?: number;
  /** Penalty applied per `info` alert. Defaults to `2`. */
  infoPenalty?: number;
}

export interface ScoringInput {
  alerts: readonly ValidationAlert[];
  attempts: number;
  maxRetries?: number;
}

const DEFAULT_SCORING_CONFIG: Required<ScoringConfig> = {
  baseScore: 100,
  retryPenalty: 12,
  errorPenalty: 25,
  warningPenalty: 10,
  infoPenalty: 2,
};

/**
 * Calculates a deterministic confidence score between 0 and 100, penalizing
 * validation alerts (by severity) and retry attempts.
 */
export function calculateConfidence(
  input: ScoringInput,
  config: ScoringConfig = {},
): number {
  const weights: Required<ScoringConfig> = {
    baseScore: config.baseScore ?? DEFAULT_SCORING_CONFIG.baseScore,
    retryPenalty: config.retryPenalty ?? DEFAULT_SCORING_CONFIG.retryPenalty,
    errorPenalty: config.errorPenalty ?? DEFAULT_SCORING_CONFIG.errorPenalty,
    warningPenalty:
      config.warningPenalty ?? DEFAULT_SCORING_CONFIG.warningPenalty,
    infoPenalty: config.infoPenalty ?? DEFAULT_SCORING_CONFIG.infoPenalty,
  };

  let score = weights.baseScore;

  const retries = Math.max(0, input.attempts - 1);
  score -= retries * weights.retryPenalty;

  for (const alert of input.alerts) {
    switch (alert.severity) {
      case "error":
        score -= weights.errorPenalty;
        break;
      case "warning":
        score -= weights.warningPenalty;
        break;
      case "info":
        score -= weights.infoPenalty;
        break;
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Classifies a 0..100 confidence score into a qualitative tier.
 */
export function summarizeConfidence(score: number): ConfidenceLevel {
  if (score >= 85) {
    return "high";
  }
  if (score >= 60) {
    return "medium";
  }
  return "low";
}
