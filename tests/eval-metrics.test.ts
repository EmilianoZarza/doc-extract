import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  aggregateMetrics,
  createExtractor,
  evaluateDocument,
  exactMatch,
  formatEvalReportMarkdown,
  mockProvider,
  numericRelativeError,
  runEvalSuite,
  stringSimilarity,
} from "../src/index.js";

const DocSchema = z.object({
  proveedor: z.string(),
  cuit: z.string(),
  total: z.number(),
  items: z.array(
    z.object({
      producto: z.string(),
      cantidad: z.number(),
      subtotal: z.number(),
    }),
  ),
});

describe("eval metrics", () => {
  it("evaluates exactMatch with trimming, case-insensitivity, and numeric tolerance", () => {
    expect(exactMatch("  Agro SA  ", "Agro SA")).toBe(true);
    expect(exactMatch("agro sa", "Agro SA", { caseInsensitive: true })).toBe(
      true,
    );
    expect(exactMatch("agro sa", "Agro SA")).toBe(false);
    expect(exactMatch(100.005, 100, { numericTolerance: 0.01 })).toBe(true);
    expect(exactMatch(100.5, 100, { numericTolerance: 0.01 })).toBe(false);
    expect(exactMatch({ a: [1, 2] }, { a: [1, 2] })).toBe(true);
    expect(exactMatch({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
  });

  it("computes normalized Levenshtein stringSimilarity", () => {
    expect(stringSimilarity("", "")).toBe(1);
    expect(stringSimilarity("remito", "remito")).toBe(1);
    expect(stringSimilarity("abc", "xyz")).toBe(0);
    expect(stringSimilarity("S.R.L.", "SRL")).toBeCloseTo(0.5, 5);
  });

  it("computes numericRelativeError including zero expected edge cases", () => {
    expect(numericRelativeError(100, 100)).toBe(0);
    expect(numericRelativeError(110, 100)).toBeCloseTo(0.1, 5);
    expect(numericRelativeError(0, 0)).toBe(0);
    expect(numericRelativeError(5, 0)).toBe(1);
  });

  it("groups object array fields under items.<subkey> and aggregates metrics", () => {
    const doc1 = evaluateDocument(
      "d1",
      {
        proveedor: "Alfa",
        total: 200,
        items: [{ producto: "Urea", cantidad: 2, subtotal: 200 }],
      },
      {
        proveedor: "Alfa",
        total: 200,
        items: [{ producto: "Urea", cantidad: 2, subtotal: 200 }],
      },
    );

    const doc2 = evaluateDocument(
      "d2",
      {
        proveedor: "Beta",
        total: 110,
        items: [{ producto: "Soja", cantidad: 2, subtotal: 110 }],
      },
      {
        proveedor: "Betas",
        total: 100,
        items: [{ producto: "Soja", cantidad: 2, subtotal: 100 }],
      },
    );

    const report = aggregateMetrics([doc1, doc2]);
    const byField = new Map(report.fields.map((f) => [f.field, f]));

    expect(report.summary.totalCases).toBe(2);
    expect(report.summary.succeededCases).toBe(2);
    expect(byField.get("proveedor")?.exactMatchRate).toBe(0.5);
    expect(byField.get("proveedor")?.avgStringSimilarity).toBeCloseTo(0.9, 5);
    expect(byField.get("items.subtotal")?.exactMatchRate).toBe(0.5);
    expect(byField.get("items.subtotal")?.avgNumericRelativeError).toBeCloseTo(
      0.05,
      5,
    );
  });
});

describe("runEvalSuite", () => {
  it("runs cases with mockProvider, isolates failures, and formats Markdown report", async () => {
    const expectedOk = {
      proveedor: "Demo S.A.",
      cuit: "30-99000137-0",
      total: 1000,
      items: [{ producto: "Gasoil", cantidad: 1, subtotal: 1000 }],
    };

    const extractor = createExtractor({
      provider: mockProvider({
        byFilename: {
          "ok.pdf": expectedOk,
          "broken.pdf": "not-json{{{",
        },
      }),
      maxRetries: 0,
    });

    const report = await runEvalSuite({
      extractor,
      schema: DocSchema,
      cases: [
        {
          id: "case-ok",
          file: {
            buffer: Buffer.from("ok"),
            mimeType: "application/pdf",
            filename: "ok.pdf",
          },
          expected: expectedOk,
        },
        {
          id: "case-broken",
          file: {
            buffer: Buffer.from("broken"),
            mimeType: "application/pdf",
            filename: "broken.pdf",
          },
          expected: expectedOk,
        },
      ],
    });

    expect(report.summary.totalCases).toBe(2);
    expect(report.summary.succeededCases).toBe(1);
    expect(report.summary.failedCases).toBe(1);
    expect(report.cases.find((c) => c.id === "case-broken")?.ok).toBe(false);

    const md = formatEvalReportMarkdown(report);
    expect(md).toContain("| Campo | Muestras | Exact Match |");
    expect(md).toContain("`items.subtotal`");
    expect(md).toContain("1/2 succeeded (1 failed)");
  });
});
