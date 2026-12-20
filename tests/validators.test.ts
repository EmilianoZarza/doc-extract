import { describe, expect, it } from "vitest";
import {
  checkLineItemTotals,
  cuitValidator,
  isoDateValidator,
  isValidCuit,
  isValidIsoDate,
  normalizeCuit,
  normalizeIsoDate,
  validateCuit,
  validateIsoDate,
} from "../src/index.js";

function computeCuitWithCheck(prefix: string, base8: string): {
  cuit: string;
  remainder: number;
} {
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const first10 = `${prefix}${base8}`;
  const sum = weights.reduce((acc, w, i) => acc + Number(first10[i]) * w, 0);
  const remainder = sum % 11;
  const check = remainder === 0 ? 0 : 11 - remainder;
  return { cuit: `${prefix}-${base8}-${check}`, remainder };
}

function findRemainderOneBase(): string {
  for (let n = 99_000_000; n < 99_001_000; n++) {
    const { remainder } = computeCuitWithCheck("20", String(n));
    if (remainder === 1) {
      return String(n);
    }
  }
  throw new Error("No remainder-1 base found");
}

describe("CUIT validators", () => {
  it("normalizes hyphenated and 11-digit CUIT formats", () => {
    expect(normalizeCuit("30-99000137-0")).toBe("30990001370");
    expect(normalizeCuit("  30990001370  ")).toBe("30990001370");
    expect(normalizeCuit("30-9900013-0")).toBeNull();
    expect(normalizeCuit("30.99000137.0")).toBeNull();
  });

  it("validates AFIP module-11 check digit correctly", () => {
    const sample = computeCuitWithCheck("30", "99000274");
    expect(sample.remainder).not.toBe(1);
    expect(isValidCuit(sample.cuit)).toBe(true);
    expect(isValidCuit(sample.cuit.replaceAll("-", ""))).toBe(true);

    // Flip last digit -> invalid checksum
    const last = Number(sample.cuit.slice(-1));
    const wrongCheck = `${sample.cuit.slice(0, -1)}${(last + 1) % 10}`;
    expect(isValidCuit(wrongCheck)).toBe(false);
    expect(validateCuit(wrongCheck)?.code).toBe("INVALID_CUIT_CHECKSUM");
  });

  it("rejects invalid AFIP prefixes and remainder-1 sequences", () => {
    const badPrefix = computeCuitWithCheck("99", "12345678").cuit;
    expect(isValidCuit(badPrefix)).toBe(false);

    const rem1Base = findRemainderOneBase();
    // Even if someone forces check digit 9, remainder 1 is mathematically invalid
    expect(isValidCuit(`20-${rem1Base}-9`)).toBe(false);
    expect(isValidCuit(`20-${rem1Base}-0`)).toBe(false);
  });

  it("emits format error alert and supports cuitValidator factory", () => {
    expect(validateCuit("abc", "emisor.cuit")).toMatchObject({
      code: "INVALID_CUIT_FORMAT",
      severity: "error",
      field: "emisor.cuit",
    });

    const validator = cuitValidator<{ cuit?: string }>((d) => d.cuit);
    expect(validator({})).toBeNull();
    expect(validator({ cuit: "invalid" })?.code).toBe("INVALID_CUIT_FORMAT");
  });
});

describe("ISO date validators", () => {
  it("validates strict YYYY-MM-DD calendar dates including leap years", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2025-02-29")).toBe(false);
    expect(isValidIsoDate("2026-04-31")).toBe(false);
    expect(isValidIsoDate("15/01/2026")).toBe(false);
  });

  it("normalizes LatAm dates and ISO timestamps to YYYY-MM-DD", () => {
    expect(normalizeIsoDate("2026-12-20")).toBe("2026-12-20");
    expect(normalizeIsoDate("2026-12-20T14:30:00Z")).toBe("2026-12-20");
    expect(normalizeIsoDate("5/3/2026")).toBe("2026-03-05");
    expect(normalizeIsoDate("20-12-2026")).toBe("2026-12-20");
    expect(normalizeIsoDate("20.12.2026")).toBe("2026-12-20");
    expect(normalizeIsoDate("31/02/2026")).toBeNull();
  });

  it("returns warning for normalizable non-ISO date and error for invalid date", () => {
    expect(validateIsoDate("2026-12-20")).toBeNull();

    const warning = validateIsoDate("20/12/2026", "fecha");
    expect(warning).toMatchObject({
      code: "NON_ISO_DATE",
      severity: "warning",
      field: "fecha",
      details: { value: "20/12/2026", normalized: "2026-12-20" },
    });

    const err = validateIsoDate("99/99/2026", "fecha");
    expect(err).toMatchObject({
      code: "INVALID_DATE",
      severity: "error",
      field: "fecha",
    });

    const validator = isoDateValidator<{ fecha?: string }>((d) => d.fecha);
    expect(validator({})).toBeNull();
    expect(validator({ fecha: "20/12/2026" })?.code).toBe("NON_ISO_DATE");
  });
});

describe("checkLineItemTotals", () => {
  it("passes exact and within-tolerance line items", () => {
    const alerts = checkLineItemTotals(
      [
        { producto: "A", cantidad: 3, precio_unitario: 100.1, subtotal: 300.3 },
        { producto: "B", cantidad: 2, precio_unitario: 50, subtotal: 100.01 },
      ],
      { tolerance: 0.02, expectedTotal: 400.31 },
    );
    expect(alerts).toEqual([]);
  });

  it("emits LINE_ITEM_ARITHMETIC_MISMATCH and TOTAL_MISMATCH on discrepancies", () => {
    const alerts = checkLineItemTotals(
      [
        { producto: "Gasoil", cantidad: 100, precio_unitario: 1200, subtotal: 125000 },
        { producto: "Urea", cantidad: 2, precio_unitario: 1000, subtotal: 2000 },
      ],
      { expectedTotal: 130000 },
    );

    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toMatchObject({
      code: "LINE_ITEM_ARITHMETIC_MISMATCH",
      severity: "error",
      field: "items[0].subtotal",
    });
    expect(alerts[1]).toMatchObject({
      code: "TOTAL_MISMATCH",
      severity: "error",
      field: "total",
    });
  });

  it("supports relativeTolerance for large amounts", () => {
    const alerts = checkLineItemTotals(
      [
        {
          producto: "Fertilizante granel",
          cantidad: 1000,
          precio_unitario: 1000,
          subtotal: 1_000_500, // 0.05% diff
        },
      ],
      { tolerance: 0.02, relativeTolerance: 0.001 },
    );
    expect(alerts).toEqual([]);
  });
});
