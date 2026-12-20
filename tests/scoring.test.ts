import { describe, expect, it } from "vitest";
import {
  calculateConfidence,
  summarizeConfidence,
  type ValidationAlert,
} from "../src/index.js";

const alert = (severity: ValidationAlert["severity"]): ValidationAlert => ({
  code: `TEST_${severity.toUpperCase()}`,
  message: severity,
  severity,
});

describe("scoring", () => {
  it("returns 100 for first-attempt extraction with no alerts", () => {
    expect(calculateConfidence({ alerts: [], attempts: 1 })).toBe(100);
  });

  it("penalizes retries and alert severities with default weights", () => {
    const score = calculateConfidence({
      attempts: 2, // -12
      alerts: [alert("error"), alert("warning"), alert("info")], // -25 -10 -2
    });
    expect(score).toBe(51);
  });

  it("clamps scores strictly to [0, 100]", () => {
    expect(
      calculateConfidence({
        attempts: 5,
        alerts: [alert("error"), alert("error"), alert("error")],
      }),
    ).toBe(0);

    expect(
      calculateConfidence({ alerts: [], attempts: 0 }, { baseScore: 150 }),
    ).toBe(100);
  });

  it("supports custom penalty weights", () => {
    const score = calculateConfidence(
      {
        attempts: 3,
        alerts: [alert("warning")],
      },
      { baseScore: 95, retryPenalty: 5, warningPenalty: 15 },
    );
    expect(score).toBe(70); // 95 - 10 - 15
  });

  it("classifies qualitative confidence levels", () => {
    expect(summarizeConfidence(100)).toBe("high");
    expect(summarizeConfidence(85)).toBe("high");
    expect(summarizeConfidence(84)).toBe("medium");
    expect(summarizeConfidence(60)).toBe("medium");
    expect(summarizeConfidence(59)).toBe("low");
    expect(summarizeConfidence(0)).toBe("low");
  });
});
