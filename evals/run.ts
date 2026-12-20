import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkLineItemTotals,
  createExtractor,
  cuitValidator,
  formatEvalReportMarkdown,
  isoDateValidator,
  mockProvider,
  runEvalSuite,
  type EvalCase,
} from "../src/index.js";
import { ComprobanteSchema, type Comprobante, type EvalManifest } from "./schema.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATASET_DIR = path.join(__dirname, "dataset");
const SAMPLES_DIR = path.join(DATASET_DIR, "samples");
const BASELINES_DIR = path.join(__dirname, "baselines");
const BASELINE_PATH = path.join(BASELINES_DIR, "v0.1.0.json");

/**
 * Produces deterministic mock predictions across the 30 synthetic documents,
 * intentionally injecting 3 realistic OCR-like imperfections so eval metrics,
 * business validators, and confidence scoring are visibly exercised.
 */
function buildDeterministicPredictions(
  manifest: EvalManifest,
): Record<string, Comprobante> {
  const map: Record<string, Comprobante> = {};

  for (const testCase of manifest.cases) {
    const cloned: Comprobante = structuredClone(testCase.expected);

    if (testCase.id === "doc-05") {
      // Simulate non-ISO LatAm date format (DD/MM/YYYY) -> triggers NON_ISO_DATE warning
      const [yyyy, mm, dd] = cloned.fecha.split("-");
      cloned.fecha = `${dd}/${mm}/${yyyy}`;
    } else if (testCase.id === "doc-12") {
      // Simulate minor OCR typo on supplier name -> lowers string similarity slightly
      cloned.proveedor = cloned.proveedor.replace("S.R.L.", "SRL");
    } else if (testCase.id === "doc-21") {
      // Simulate minor arithmetic OCR slip on first item subtotal -> triggers LINE_ITEM_ARITHMETIC_MISMATCH
      const firstItem = cloned.items[0];
      if (firstItem) {
        firstItem.subtotal = Number((firstItem.subtotal + 12.5).toFixed(2));
      }
    }

    map[testCase.filename] = cloned;
  }

  return map;
}

async function main(): Promise<void> {
  const updateBaseline = process.argv.includes("--update-baseline");

  const manifestRaw = readFileSync(
    path.join(DATASET_DIR, "manifest.json"),
    "utf8",
  );
  const manifest = JSON.parse(manifestRaw) as EvalManifest;

  const byFilename = buildDeterministicPredictions(manifest);

  const extractor = createExtractor({
    provider: mockProvider({
      byFilename,
      model: "mock-eval-v0.1.0",
    }),
    maxRetries: 1,
    validators: [
      cuitValidator<Comprobante>((doc) => doc.cuit, "cuit"),
      isoDateValidator<Comprobante>((doc) => doc.fecha, "fecha"),
      (doc: Comprobante) =>
        checkLineItemTotals(doc.items, { expectedTotal: doc.total }),
    ],
  });

  const cases: EvalCase<typeof ComprobanteSchema>[] = manifest.cases.map(
    (entry) => ({
      id: entry.id,
      file: {
        buffer: readFileSync(path.join(SAMPLES_DIR, entry.filename)),
        mimeType: entry.mimeType,
        filename: entry.filename,
      },
      expected: entry.expected,
    }),
  );

  const report = await runEvalSuite({
    extractor,
    schema: ComprobanteSchema,
    cases,
    instructions: "Extraé los datos estructurados del comprobante sintético.",
  });

  console.log(formatEvalReportMarkdown(report));

  if (updateBaseline) {
    mkdirSync(BASELINES_DIR, { recursive: true });
    const snapshot = {
      version: "0.1.0",
      provider: "mock",
      model: "mock-eval-v0.1.0",
      datasetVersion: manifest.version,
      summary: report.summary,
      fields: report.fields,
    };
    writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify(snapshot, null, 2)}\n`,
      "utf8",
    );
    console.log(`\nUpdated baseline snapshot at ${BASELINE_PATH}`);
  }
}

main().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
