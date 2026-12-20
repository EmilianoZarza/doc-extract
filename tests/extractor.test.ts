import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  checkLineItemTotals,
  createExtractor,
  cuitValidator,
  ExtractionError,
  geminiProvider,
  isoDateValidator,
  mockProvider,
  type GeminiClientLike,
  type ProviderExtractParams,
} from "../src/index.js";

const RemitoSchema = z.object({
  proveedor: z.string(),
  cuit: z.string(),
  fecha: z.string(),
  items: z.array(
    z.object({
      producto: z.string(),
      cantidad: z.number(),
      precio_unitario: z.number(),
      subtotal: z.number(),
    }),
  ),
});

const SAMPLE_FILE = {
  buffer: Buffer.from("%PDF-1.4 mock"),
  mimeType: "application/pdf",
  filename: "remito-001.pdf",
};

const VALID_DOC = {
  proveedor: "Insumos del Sur S.A. (Ficticio)",
  cuit: "30-99000137-0",
  fecha: "2026-01-15",
  items: [
    {
      producto: "Urea Granulada 50kg",
      cantidad: 10,
      precio_unitario: 31800,
      subtotal: 318000,
    },
  ],
};

// Recompute a guaranteed-valid CUIT for 30-99000137-X just for tests
function makeValidCuit(prefix: string, base8: string): string {
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const first10 = `${prefix}${base8}`;
  const sum = weights.reduce((acc, w, i) => acc + Number(first10[i]) * w, 0);
  const rem = sum % 11;
  const check = rem === 0 ? 0 : 11 - rem;
  return `${prefix}-${base8}-${check}`;
}

const VALID_CUIT = makeValidCuit("30", "99000137");
const VALID_DOC_CHECKED = { ...VALID_DOC, cuit: VALID_CUIT };

describe("createExtractor", () => {
  it("extracts and validates typed data on the first attempt", async () => {
    const extractor = createExtractor({
      provider: mockProvider({
        response: VALID_DOC_CHECKED,
        model: "mock-test",
        tokens: { inputTokens: 120, outputTokens: 80, totalTokens: 200 },
      }),
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
    });

    expect(result.data).toEqual(VALID_DOC_CHECKED);
    expect(result.confidence).toBe(100);
    expect(result.alerts).toEqual([]);
    expect(result.meta.provider).toBe("mock");
    expect(result.meta.model).toBe("mock-test");
    expect(result.meta.attempts).toBe(1);
    expect(result.meta.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.meta.tokens).toEqual({
      inputTokens: 120,
      outputTokens: 80,
      totalTokens: 200,
    });
  });

  it("parses raw JSON strings wrapped in markdown code fences", async () => {
    const fenced = "```json\n" + JSON.stringify(VALID_DOC_CHECKED) + "\n```";
    const extractor = createExtractor({
      provider: mockProvider({ response: fenced }),
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
    });

    expect(result.data).toEqual(VALID_DOC_CHECKED);
    expect(result.meta.attempts).toBe(1);
  });

  it("retries when provider returns malformed JSON and succeeds on next attempt", async () => {
    const seen: ProviderExtractParams[] = [];
    const extractor = createExtractor({
      provider: mockProvider({
        responses: ["{ not valid json", VALID_DOC_CHECKED],
        tokens: { inputTokens: 50, outputTokens: 25, totalTokens: 75 },
        onCall: (p) => seen.push(p),
      }),
      maxRetries: 2,
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
    });

    expect(result.meta.attempts).toBe(2);
    expect(result.confidence).toBe(88); // 100 - 12 (1 retry)
    expect(result.meta.tokens).toEqual({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
    });
    expect(seen).toHaveLength(2);
    expect(seen[0]?.previousError).toBeUndefined();
    expect(seen[1]?.previousError).toContain("Invalid JSON output");
  });

  it("retries on Zod schema mismatch and passes validation details in previousError", async () => {
    const seen: ProviderExtractParams[] = [];
    const extractor = createExtractor({
      provider: mockProvider({
        responses: [
          { ...VALID_DOC_CHECKED, items: "should-be-array" },
          VALID_DOC_CHECKED,
        ],
        onCall: (p) => seen.push(p),
      }),
      maxRetries: 2,
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
    });

    expect(result.meta.attempts).toBe(2);
    expect(seen[1]?.previousError).toContain("Schema validation failed");
    expect(seen[1]?.previousError).toContain("items");
  });

  it("retries when provider throws a transient error", async () => {
    const extractor = createExtractor({
      provider: mockProvider({
        responses: [new Error("Transient 503"), VALID_DOC_CHECKED],
      }),
      maxRetries: 1,
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
    });

    expect(result.data).toEqual(VALID_DOC_CHECKED);
    expect(result.meta.attempts).toBe(2);
  });

  it("throws ExtractionError with attempts and validationIssues when retries are exhausted", async () => {
    const extractor = createExtractor({
      provider: mockProvider({
        response: { proveedor: "Only one field" },
      }),
      maxRetries: 2,
    });

    let caught: unknown;
    try {
      await extractor.extract({
        file: SAMPLE_FILE,
        schema: RemitoSchema,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ExtractionError);
    const err = caught as ExtractionError;
    expect(err.attempts).toBe(3);
    expect(err.validationIssues?.length).toBeGreaterThan(0);
  });

  it("runs global and per-call validators and penalizes confidence", async () => {
    const badDoc = {
      ...VALID_DOC_CHECKED,
      fecha: "15/01/2026", // NON_ISO_DATE warning (-10)
      items: [
        {
          producto: "Semilla",
          cantidad: 2,
          precio_unitario: 100,
          subtotal: 250, // LINE_ITEM_ARITHMETIC_MISMATCH error (-25)
        },
      ],
    };

    const extractor = createExtractor({
      provider: mockProvider({ response: badDoc }),
      validators: [cuitValidator((doc) => doc.cuit, "cuit")],
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
      validators: [
        isoDateValidator((doc) => doc.fecha, "fecha"),
        (doc) => checkLineItemTotals(doc.items),
      ],
    });

    expect(result.alerts.map((a) => a.code)).toEqual([
      "NON_ISO_DATE",
      "LINE_ITEM_ARITHMETIC_MISMATCH",
    ]);
    expect(result.confidence).toBe(65); // 100 - 10 - 25
  });

  it("aborts immediately without calling provider when signal is already aborted", async () => {
    const onCall = vi.fn();
    const extractor = createExtractor({
      provider: mockProvider({ response: VALID_DOC_CHECKED, onCall }),
      maxRetries: 3,
    });

    const controller = new AbortController();
    controller.abort(new Error("User cancelled"));

    await expect(
      extractor.extract({
        file: SAMPLE_FILE,
        schema: RemitoSchema,
        signal: controller.signal,
      }),
    ).rejects.toThrow("User cancelled");

    expect(onCall).not.toHaveBeenCalled();
  });
});

describe("geminiProvider", () => {
  it("sends base64 inlineData, structured output JSON schema, and maps token usage", async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify(VALID_DOC_CHECKED),
      usageMetadata: {
        promptTokenCount: 210,
        candidatesTokenCount: 95,
        totalTokenCount: 305,
      },
    });
    const fakeClient: GeminiClientLike = {
      models: { generateContent },
    };

    const extractor = createExtractor({
      provider: geminiProvider({
        apiKey: "fake-key-for-unit-test",
        model: "gemini-2.5-flash",
        temperature: 0,
        systemInstruction: "Return strict JSON.",
        client: fakeClient,
      }),
    });

    const result = await extractor.extract({
      file: SAMPLE_FILE,
      schema: RemitoSchema,
      instructions: "Extract remito fields.",
    });

    expect(result.data).toEqual(VALID_DOC_CHECKED);
    expect(result.meta.provider).toBe("gemini");
    expect(result.meta.model).toBe("gemini-2.5-flash");
    expect(result.meta.tokens).toEqual({
      inputTokens: 210,
      outputTokens: 95,
      totalTokens: 305,
    });

    expect(generateContent).toHaveBeenCalledTimes(1);
    const req = generateContent.mock.calls[0]?.[0];
    expect(req.model).toBe("gemini-2.5-flash");
    expect(req.config.responseMimeType).toBe("application/json");
    expect(req.config.responseJsonSchema).toBeDefined();
    expect(req.config.temperature).toBe(0);
    expect(req.config.systemInstruction).toBe("Return strict JSON.");
    expect(req.contents[0].inlineData.mimeType).toBe("application/pdf");
    expect(req.contents[0].inlineData.data).toBe(
      SAMPLE_FILE.buffer.toString("base64"),
    );
    expect(req.contents[1]).toContain("Extract remito fields.");
  });

  it("enforces timeout when Gemini request hangs", async () => {
    const fakeClient: GeminiClientLike = {
      models: {
        generateContent: () => new Promise(() => {}),
      },
    };

    const provider = geminiProvider({
      apiKey: "fake-key",
      timeoutMs: 30,
      client: fakeClient,
    });

    await expect(
      provider.extract({
        file: SAMPLE_FILE,
        jsonSchema: { type: "object" },
        attempt: 1,
      }),
    ).rejects.toThrow(/timed out after 30ms/i);
  });
});
