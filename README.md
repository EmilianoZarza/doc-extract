# doc-extract

[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.1.0-blue.svg)](package.json)

Librería **open source en TypeScript** para extracción documental estructurada con IA: le pasás un esquema **Zod** y un PDF o imagen, y devuelve datos tipados, puntaje de confianza (`0–100`), alertas determinísticas de auditoría y una suite de **evaluación de precisión (evals)**.

> **Estado:** `v0.1.0` funcional (sin publicar en npm todavía). Extraída de la experiencia de [AgroScan AI](https://github.com/EmilianoZarza/agroscan-ai).

## Qué incluye v0.1.0

- Core agnóstico del proveedor con interfaz pluggable `ExtractionProvider` y conversión automática de esquemas Zod a JSON Schema.
- `mockProvider` determinístico para tests unitarios y evals locales sin gastar tokens.
- `geminiProvider` basado en `@google/genai` (peer dependency **opcional**, cargado de forma lazy) con structured output JSON y timeout.
- `createExtractor` con validación Zod, reintentos configurables (pasando el error previo al modelo), acumulación de tokens, latencia e integración con validadores.
- Validadores determinísticos reutilizables:
  - CUIT argentino (formato + prefijos AFIP válidos + dígito verificador módulo 11).
  - Fecha ISO `YYYY-MM-DD` y normalización desde formatos `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY` o timestamps ISO.
  - Chequeo aritmético de ítems (`cantidad * precio_unitario ≈ subtotal`) y total general opcional.
- Scoring de confianza determinístico (`0–100`) que penaliza reintentos y alertas por severidad (`error`, `warning`, `info`).
- Suite de evaluación (`eval/metrics.ts`, `eval/runner.ts`) con dataset sintético de 30 comprobantes ficticios (10 remitos, 10 facturas, 10 vales de combustible) y baseline `evals/baselines/v0.1.0.json`.

## Instalación

```bash
npm install doc-extract zod

# Opcional: solo si usás geminiProvider
npm install @google/genai
```

## Uso rápido

### Con `geminiProvider`

```ts
import { z } from "zod";
import {
  createExtractor,
  geminiProvider,
  cuitValidator,
  isoDateValidator,
  checkLineItemTotals,
} from "doc-extract";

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
  total: z.number(),
});

const extractor = createExtractor({
  provider: geminiProvider({
    apiKey: process.env.GEMINI_API_KEY!,
    model: "gemini-2.5-flash",
    timeoutMs: 30_000,
  }),
  maxRetries: 2,
  validators: [
    cuitValidator((doc) => doc.cuit, "cuit"),
    isoDateValidator((doc) => doc.fecha, "fecha"),
    (doc) => checkLineItemTotals(doc.items, { expectedTotal: doc.total }),
  ],
});

const result = await extractor.extract({
  file: { buffer, mimeType: "application/pdf", filename: "remito.pdf" },
  schema: RemitoSchema,
  instructions: "Extraé los datos de este remito agropecuario argentino.",
});

// result.data       -> tipado como z.infer<typeof RemitoSchema>
// result.confidence -> 0..100
// result.alerts     -> ValidationAlert[]
// result.meta       -> { provider, model, latencyMs, attempts, tokens? }
```

### Con `mockProvider` (tests sin tokens)

```ts
import { createExtractor, mockProvider } from "doc-extract";

const extractor = createExtractor({
  provider: mockProvider({
    responses: [
      "{ json malformado", // 1° intento: falla y reintenta
      { proveedor: "Demo S.A.", cuit: "30-99000137-0", fecha: "2026-01-15", items: [], total: 0 },
    ],
  }),
  maxRetries: 2,
});
```

## API principal

| Export | Descripción |
| --- | --- |
| `createExtractor(config)` | Crea un extractor tipado con validación Zod, reintentos, validadores y scoring. |
| `ExtractionProvider` | Interfaz pluggable para implementar nuevos proveedores (OpenAI, Anthropic, local, etc.). |
| `zodToJsonSchema(schema)` | Convierte esquemas Zod v4 a JSON Schema para structured outputs. |
| `mockProvider(options)` | Proveedor determinístico (`responder`, `byFilename`, `responses`, `response`, `error`, `delayMs`). |
| `geminiProvider(options)` | Adaptador lazy para `@google/genai` con structured output JSON y timeout (`AbortController`). |
| `isValidCuit`, `normalizeCuit`, `validateCuit`, `cuitValidator` | Validación de CUIT argentino (formato + módulo 11 AFIP). |
| `isValidIsoDate`, `normalizeIsoDate`, `validateIsoDate`, `isoDateValidator` | Validación y normalización de fechas ISO `YYYY-MM-DD`. |
| `checkLineItemTotals(items, options)` | Verificación aritmética de líneas y total general. |
| `calculateConfidence`, `summarizeConfidence` | Puntaje `0–100` y nivel cualitativo (`high`, `medium`, `low`). |
| `exactMatch`, `stringSimilarity`, `numericRelativeError`, `evaluateDocument`, `aggregateMetrics`, `formatEvalReportMarkdown` | Métricas de evaluación por campo y reporte Markdown. |
| `runEvalSuite(options)` | Ejecuta un extractor sobre un conjunto de casos etiquetados sin abortar ante fallos individuales. |

## Suite de evaluación (`evals/`)

Todos los documentos en `evals/dataset/` son **100% sintéticos y ficticios** (sin datos reales de personas ni empresas).

```bash
# Regenerar los 30 PDFs sintéticos y manifest.json
npm run eval:generate

# Correr la suite contra mockProvider e imprimir el reporte Markdown
npm run eval

# Actualizar evals/baselines/v0.1.0.json
npm run eval -- --update-baseline
```

Resultado baseline actual (`v0.1.0`, `mock-eval-v0.1.0` con 3 imperfecciones controladas tipo OCR para ejercitar métricas y validadores):

- **Cases:** 30/30 succeeded (0 failed)
- **Overall Exact Match:** 99.2%
- **Avg Confidence:** 98.0/100
- **Avg Attempts:** 1.00

| Campo | Muestras | Exact Match | Similitud String | Error Rel. Num. |
| --- | ---: | ---: | ---: | ---: |
| `tipo` | 30 | 100.0% | 100.0% | — |
| `numero` | 30 | 100.0% | 100.0% | — |
| `proveedor` | 30 | 96.7% | 99.7% | — |
| `cuit` | 30 | 100.0% | 100.0% | — |
| `fecha` | 30 | 96.7% | 96.7% | — |
| `items.producto` | 45 | 100.0% | 100.0% | — |
| `items.cantidad` | 45 | 100.0% | — | 0.0% |
| `items.precio_unitario` | 45 | 100.0% | — | 0.0% |
| `items.subtotal` | 45 | 97.8% | — | 0.0% |
| `total` | 30 | 100.0% | — | 0.0% |

## Desarrollo y verificación

```bash
npm run typecheck   # npx tsc --noEmit
npm test            # Vitest (30 tests unitarios, 0 llamadas a red)
npm run eval        # Suite de evals con mockProvider
npm run build       # Build ESM + CJS + .d.ts con tsup
```

## Roadmap

- [x] Interfaz `ExtractionProvider` + `mockProvider` (tests sin tokens) + `geminiProvider`
- [x] `createExtractor` con validación Zod, reintentos y metadata (latencia, intentos, tokens)
- [x] Validadores de negocio: CUIT argentino (módulo 11), fechas ISO y aritmética de ítems
- [x] Dataset sintético de 30 comprobantes (sin datos reales) + runner `npm run eval` + baseline `v0.1.0`
- [ ] Publicación en npm e integración real en `agroscan-ai`

## Licencia

MIT © 2026 Emiliano Zarza
