import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Comprobante, EvalManifest, ManifestCase } from "./schema.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATASET_DIR = path.join(__dirname, "dataset");
const SAMPLES_DIR = path.join(DATASET_DIR, "samples");

const CUIT_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

/**
 * Computes a mathematically valid synthetic Argentine CUIT (AFIP mod 11)
 * using fictional 8-digit base numbers.
 */
function buildSyntheticCuit(prefix: "30" | "33" | "20" | "27", base8: number): string {
  const padded = String(base8).padStart(8, "0");
  let activePrefix: "20" | "23" | "27" | "30" | "33" = prefix;

  for (let attempt = 0; attempt < 2; attempt++) {
    const first10 = `${activePrefix}${padded}`;
    let sum = 0;
    for (let i = 0; i < CUIT_WEIGHTS.length; i++) {
      sum += Number(first10[i]) * (CUIT_WEIGHTS[i] ?? 0);
    }
    const remainder = sum % 11;
    if (remainder === 1) {
      activePrefix = activePrefix === "30" ? "33" : "23";
      continue;
    }
    const checkDigit = remainder === 0 ? 0 : 11 - remainder;
    return `${activePrefix}-${padded}-${checkDigit}`;
  }

  throw new Error(`Could not build synthetic CUIT for ${prefix}-${padded}`);
}

function escapePdfText(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)")
    // Keep strictly ASCII in standard Helvetica PDF font
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Builds a minimal valid PDF 1.4 buffer containing readable document lines.
 */
function buildMinimalPdf(lines: readonly string[]): Buffer {
  const textCommands = [
    "BT",
    "/F1 11 Tf",
    "40 760 Td",
    "15 TL",
    ...lines.map((line, i) =>
      i === 0 ? `(${escapePdfText(line)}) Tj` : `T* (${escapePdfText(line)}) Tj`,
    ),
    "ET",
  ].join("\n");

  const streamBytes = Buffer.byteLength(textCommands, "latin1");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${streamBytes} >>\nstream\n${textCommands}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}

const FICTIONAL_SUPPLIERS = [
  "Insumos del Sur S.A. (Ficticio)",
  "Semillas Pampanas S.R.L. (Ficticio)",
  "Agroservicios Horizonte S.A. (Ficticio)",
  "Estacion Ruta 9 S.R.L. (Ficticio)",
  "Cooperativa El Trebol Demo (Ficticio)",
  "Fertilizantes Litoral S.A. (Ficticio)",
  "Combustibles del Valle S.R.L. (Ficticio)",
  "Maquinaria Norte Demo S.A. (Ficticio)",
  "Distribuidora Campo Verde S.R.L. (Ficticio)",
  "Soluciones Agricolas Prueba S.A. (Ficticio)",
] as const;

const PRODUCTS_BY_TYPE = {
  remito: [
    { producto: "Semilla Soja Bolsa 40kg", precio: 42500 },
    { producto: "Urea Granulada Bolsa 50kg", precio: 31800 },
    { producto: "Glifosato Bidon 20L", precio: 89400 },
    { producto: "Fertilizante Fosfatado 50kg", precio: 36200 },
  ],
  factura: [
    { producto: "Servicio de Pulverizacion (ha)", precio: 14500 },
    { producto: "Alquiler de Tolva (dia)", precio: 95000 },
    { producto: "Analisis de Suelo Laboratorio", precio: 28000 },
    { producto: "Flete Rural Corta Distancia (km)", precio: 2400 },
  ],
  vale_combustible: [
    { producto: "Gasoil Grado 2 (litros)", precio: 1280 },
    { producto: "Gasoil Grado 3 (litros)", precio: 1490 },
    { producto: "Nafta Super (litros)", precio: 1180 },
    { producto: "Lubricante Hidraulico 20L", precio: 64500 },
  ],
} as const;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function generateCases(): ManifestCase[] {
  const types: readonly Comprobante["tipo"][] = [
    "remito",
    "factura",
    "vale_combustible",
  ];
  const cases: ManifestCase[] = [];

  for (let idx = 0; idx < 30; idx++) {
    const docNum = idx + 1;
    const id = `doc-${String(docNum).padStart(2, "0")}`;
    const filename = `${id}.pdf`;
    const tipo = types[idx % types.length] ?? "remito";
    const supplier =
      FICTIONAL_SUPPLIERS[idx % FICTIONAL_SUPPLIERS.length] ??
      FICTIONAL_SUPPLIERS[0];

    // Fully fictional base sequences in the 99xxxxxx range
    const prefix = idx % 2 === 0 ? "30" : "20";
    const base8 = 99_000_000 + docNum * 137;
    const cuit = buildSyntheticCuit(prefix, base8);

    const month = ((idx % 12) + 1);
    const day = ((idx * 3) % 27) + 1;
    const fecha = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    const catalog = PRODUCTS_BY_TYPE[tipo];
    const itemCount = (idx % 2) + 1;
    const items = [];
    let total = 0;

    for (let j = 0; j < itemCount; j++) {
      const entry = catalog[(idx + j) % catalog.length] ?? catalog[0];
      const cantidad = tipo === "vale_combustible" ? 50 + (idx % 10) * 15 : 2 + ((idx + j) % 8);
      const precio_unitario = entry.precio;
      const subtotal = round2(cantidad * precio_unitario);
      total = round2(total + subtotal);
      items.push({
        producto: entry.producto,
        cantidad,
        precio_unitario,
        subtotal,
      });
    }

    const pos = tipo === "remito" ? "0001" : tipo === "factura" ? "0002" : "0003";
    const numero = `${pos}-${String(1000 + docNum).padStart(8, "0")}`;

    const expected: Comprobante = {
      tipo,
      numero,
      proveedor: supplier,
      cuit,
      fecha,
      items,
      total,
    };

    cases.push({
      id,
      filename,
      mimeType: "application/pdf",
      expected,
    });
  }

  return cases;
}

function main(): void {
  mkdirSync(SAMPLES_DIR, { recursive: true });
  const cases = generateCases();

  for (const testCase of cases) {
    const doc = testCase.expected;
    const lines = [
      `DOCUMENTO SINTETICO DE PRUEBA - ${doc.tipo.toUpperCase()}`,
      `Numero: ${doc.numero}`,
      `Proveedor: ${doc.proveedor}`,
      `CUIT: ${doc.cuit}`,
      `Fecha: ${doc.fecha}`,
      "--- ITEMS ---",
      ...doc.items.map(
        (item, i) =>
          `${i + 1}. ${item.producto} | Cant: ${item.cantidad} | P.Unit: ${item.precio_unitario} | Subtotal: ${item.subtotal}`,
      ),
      "-------------",
      `TOTAL: ${doc.total}`,
    ];
    const pdfBuffer = buildMinimalPdf(lines);
    writeFileSync(path.join(SAMPLES_DIR, testCase.filename), pdfBuffer);
  }

  const manifest: EvalManifest = {
    version: "0.1.0",
    description:
      "30 synthetic fictional Argentine commercial documents (10 remitos, 10 facturas, 10 vales de combustible). Contains zero real data.",
    generatedAt: "2026-12-20T00:00:00.000Z",
    synthetic: true,
    cases,
  };

  writeFileSync(
    path.join(DATASET_DIR, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  console.log(
    `Generated ${cases.length} synthetic PDF documents and manifest at ${DATASET_DIR}`,
  );
}

main();
