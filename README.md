# doc-extract

[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](LICENSE)

Librería **open source en TypeScript** para extracción documental estructurada con IA: le pasás un esquema **Zod** y un PDF o imagen, y devuelve datos tipados, puntaje de confianza, alertas determinísticas de auditoría y una suite de **evaluación de precisión (evals)**.

> 🚧 **Estado:** En planificación / scaffolding inicial. Extraída de la experiencia de [AgroScan AI](https://github.com/EmilianoZarza/agroscan-ai).

## Qué problema resuelve

En apps con IA documental (remitos, facturas, vales, cartas de porte, órdenes de compra), cada proyecto suele reescribir validación de esquemas, reintentos, reglas aritméticas y manejo de errores. **`doc-extract`** lo empaqueta en un core chico, tipado y agnóstico del proveedor, con métricas medibles de precisión por campo.

## API objetivo

```ts
import { z } from "zod";
import { createExtractor, geminiProvider } from "doc-extract";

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
    })
  ),
});

const extractor = createExtractor({
  provider: geminiProvider({ apiKey: process.env.GEMINI_API_KEY! }),
  maxRetries: 2,
});

const result = await extractor.extract({
  file: { buffer, mimeType: "application/pdf" },
  schema: RemitoSchema,
});
```

## Roadmap

- [ ] Interfaz `ExtractionProvider` + `mockProvider` (tests sin tokens) + `geminiProvider`
- [ ] `createExtractor` con validación Zod, reintentos y metadata (latencia, intentos)
- [ ] Validadores de negocio: CUIT argentino (módulo 11), fechas ISO y aritmética de ítems
- [ ] Dataset sintético de 30–50 comprobantes (sin datos reales) + runner `npm run eval`
- [ ] Publicación en npm e integración real en `agroscan-ai`

## Licencia

MIT © 2026 Emiliano Zarza
