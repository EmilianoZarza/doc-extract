export type AlertSeverity = "info" | "warning" | "error";

export interface ValidationAlert {
  code: string;
  message: string;
  severity: AlertSeverity;
  field?: string;
  details?: Record<string, unknown>;
}

export type ValidatorResult =
  | ValidationAlert
  | ValidationAlert[]
  | null
  | undefined;

export type Validator<T = unknown> = (doc: T) => ValidatorResult;

const VALID_CUIT_PREFIXES = new Set([
  "20",
  "23",
  "24",
  "27",
  "30",
  "33",
  "34",
]);

const CUIT_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

const CUIT_FORMAT_REGEX = /^(?:\d{11}|\d{2}-\d{8}-\d)$/;

/**
 * Normalizes an Argentine CUIT string to 11 consecutive digits if it matches
 * a supported format (`XXXXXXXXXXX` or `XX-XXXXXXXX-X`).
 */
export function normalizeCuit(input: string): string | null {
  const trimmed = input.trim();
  if (!CUIT_FORMAT_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed.replaceAll("-", "");
}

/**
 * Validates an Argentine CUIT using format checks, valid AFIP prefixes, and
 * the module-11 check digit algorithm.
 *
 * Note: Remainder `1` is always invalid because AFIP reassigns prefixes
 * (`20`/`27`/`30` -> `23`/`33`) when a base sequence produces remainder `1`.
 */
export function isValidCuit(cuit: string): boolean {
  const normalized = normalizeCuit(cuit);
  if (normalized === null) {
    return false;
  }

  const prefix = normalized.slice(0, 2);
  if (!VALID_CUIT_PREFIXES.has(prefix)) {
    return false;
  }

  let sum = 0;
  for (let i = 0; i < CUIT_WEIGHTS.length; i++) {
    const digit = Number(normalized[i]);
    const weight = CUIT_WEIGHTS[i] ?? 0;
    sum += digit * weight;
  }

  const remainder = sum % 11;
  if (remainder === 1) {
    return false;
  }

  const expectedCheckDigit = remainder === 0 ? 0 : 11 - remainder;
  const actualCheckDigit = Number(normalized[10]);
  return actualCheckDigit === expectedCheckDigit;
}

/**
 * Validates an Argentine CUIT and returns a `ValidationAlert` if invalid,
 * or `null` when valid.
 */
export function validateCuit(
  cuit: string,
  field = "cuit",
): ValidationAlert | null {
  const normalized = normalizeCuit(cuit);
  if (normalized === null) {
    return {
      code: "INVALID_CUIT_FORMAT",
      message: `CUIT "${cuit}" does not match expected format XX-XXXXXXXX-X or 11 digits.`,
      severity: "error",
      field,
      details: { value: cuit },
    };
  }

  if (!isValidCuit(normalized)) {
    return {
      code: "INVALID_CUIT_CHECKSUM",
      message: `CUIT "${cuit}" failed AFIP prefix or module-11 check digit validation.`,
      severity: "error",
      field,
      details: { value: cuit, normalized },
    };
  }

  return null;
}

/**
 * Creates a reusable document validator that checks a CUIT field extracted
 * via `selector`.
 */
export function cuitValidator<T>(
  selector: (doc: T) => string | undefined,
  field = "cuit",
): (doc: T) => ValidationAlert | null {
  return (doc: T) => {
    const value = selector(doc);
    if (value === undefined) {
      return null;
    }
    return validateCuit(value, field);
  };
}

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_PREFIX_REGEX = /^(\d{4})-(\d{2})-(\d{2})T/;
const LATAM_DATE_REGEX = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/;

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Checks whether a string is strictly a valid ISO calendar date (`YYYY-MM-DD`).
 */
export function isValidIsoDate(input: string): boolean {
  const trimmed = input.trim();
  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return isRealCalendarDate(year, month, day);
}

/**
 * Normalizes a date string into `YYYY-MM-DD`.
 * Supports strict `YYYY-MM-DD`, ISO timestamps (`YYYY-MM-DDT...`), and
 * Latin American `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, and `D/M/YYYY`.
 */
export function normalizeIsoDate(input: string): string | null {
  const trimmed = input.trim();

  const isoMatch =
    ISO_DATE_REGEX.exec(trimmed) ?? ISO_DATETIME_PREFIX_REGEX.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return isRealCalendarDate(year, month, day)
      ? formatIsoDate(year, month, day)
      : null;
  }

  const latamMatch = LATAM_DATE_REGEX.exec(trimmed);
  if (latamMatch) {
    const day = Number(latamMatch[1]);
    const month = Number(latamMatch[2]);
    const year = Number(latamMatch[3]);
    return isRealCalendarDate(year, month, day)
      ? formatIsoDate(year, month, day)
      : null;
  }

  return null;
}

/**
 * Validates a date string against strict ISO format (`YYYY-MM-DD`).
 * Returns `null` when already strict ISO valid, a `warning` (`NON_ISO_DATE`)
 * with `details.normalized` when normalizable, or an `error` (`INVALID_DATE`).
 */
export function validateIsoDate(
  value: string,
  field = "fecha",
): ValidationAlert | null {
  if (isValidIsoDate(value)) {
    return null;
  }

  const normalized = normalizeIsoDate(value);
  if (normalized !== null) {
    return {
      code: "NON_ISO_DATE",
      message: `Date "${value}" is not in strict YYYY-MM-DD format (normalized: "${normalized}").`,
      severity: "warning",
      field,
      details: { value, normalized },
    };
  }

  return {
    code: "INVALID_DATE",
    message: `Date "${value}" is not a valid calendar date.`,
    severity: "error",
    field,
    details: { value },
  };
}

/**
 * Creates a reusable document validator that checks an ISO date field extracted
 * via `selector`.
 */
export function isoDateValidator<T>(
  selector: (doc: T) => string | undefined,
  field = "fecha",
): (doc: T) => ValidationAlert | null {
  return (doc: T) => {
    const value = selector(doc);
    if (value === undefined) {
      return null;
    }
    return validateIsoDate(value, field);
  };
}

export interface LineItemLike {
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  producto?: string;
}

export interface LineItemCheckOptions {
  /** Absolute numeric tolerance for rounding differences. Defaults to `0.02`. */
  tolerance?: number;
  /** Optional relative tolerance (e.g. `0.005` for 0.5%). Defaults to `0`. */
  relativeTolerance?: number;
  /** Field path prefix used in emitted alerts. Defaults to `"items"`. */
  fieldPrefix?: string;
  /** Optional document grand total to verify against the sum of subtotals. */
  expectedTotal?: number;
}

function exceedsTolerance(
  diff: number,
  expected: number,
  tolerance: number,
  relativeTolerance: number,
): boolean {
  const allowedRelative = Math.abs(expected) * relativeTolerance;
  return diff > Math.max(tolerance, allowedRelative);
}

/**
 * Checks line-item arithmetic (`cantidad * precio_unitario ≈ subtotal`) and
 * optionally validates that the sum of subtotals matches `expectedTotal`.
 */
export function checkLineItemTotals(
  items: readonly LineItemLike[],
  options: LineItemCheckOptions = {},
): ValidationAlert[] {
  const tolerance = options.tolerance ?? 0.02;
  const relativeTolerance = options.relativeTolerance ?? 0;
  const fieldPrefix = options.fieldPrefix ?? "items";

  const alerts: ValidationAlert[] = [];
  let sumSubtotals = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;

    const expectedSubtotal = item.cantidad * item.precio_unitario;
    const diff = Math.abs(expectedSubtotal - item.subtotal);
    sumSubtotals += item.subtotal;

    if (exceedsTolerance(diff, expectedSubtotal, tolerance, relativeTolerance)) {
      const label = item.producto ? ` (${item.producto})` : "";
      alerts.push({
        code: "LINE_ITEM_ARITHMETIC_MISMATCH",
        message: `Item #${i}${label}: ${item.cantidad} * ${item.precio_unitario} = ${expectedSubtotal.toFixed(2)}, but subtotal is ${item.subtotal.toFixed(2)}.`,
        severity: "error",
        field: `${fieldPrefix}[${i}].subtotal`,
        details: {
          index: i,
          producto: item.producto,
          cantidad: item.cantidad,
          precio_unitario: item.precio_unitario,
          expectedSubtotal: Number(expectedSubtotal.toFixed(4)),
          actualSubtotal: item.subtotal,
          difference: Number(diff.toFixed(4)),
          tolerance,
        },
      });
    }
  }

  if (options.expectedTotal !== undefined) {
    const diff = Math.abs(sumSubtotals - options.expectedTotal);
    if (
      exceedsTolerance(diff, options.expectedTotal, tolerance, relativeTolerance)
    ) {
      alerts.push({
        code: "TOTAL_MISMATCH",
        message: `Sum of item subtotals (${sumSubtotals.toFixed(2)}) does not match total (${options.expectedTotal.toFixed(2)}).`,
        severity: "error",
        field: "total",
        details: {
          sumSubtotals: Number(sumSubtotals.toFixed(4)),
          expectedTotal: options.expectedTotal,
          difference: Number(diff.toFixed(4)),
          tolerance,
        },
      });
    }
  }

  return alerts;
}
