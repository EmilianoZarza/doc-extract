# Proyecto 2: `doc-extract` — Librería open source de extracción documental con IA y evals

> **Objetivo en tu perfil:** Pasar de *"uso la API de Gemini"* a *"construyo **ingeniería de IA** medible"*. Al extraer el motor de **AgroScan AI** en una librería reutilizable con **evaluación cuantitativa de precisión**, demostrás diseño de APIs, versionado semántico, evals de LLM y madurez técnica.

---

## 1. Qué problema resuelve

En apps con IA documental (remitos, facturas, vales, cartas de porte, órdenes de compra), cada proyecto termina reescribiendo lo mismo:
- convertir un esquema Zod a JSON Schema para el modelo,
- enviar imagen/PDF y parsear JSON de forma segura,
- reintentar ante salidas malformadas,
- calcular un nivel de confianza y alertas de auditoría (ej. `cantidad * precio != subtotal`),
- **y lo más importante:** nadie mide si un cambio de prompt o de modelo mejoró o empeoró la precisión.

**`doc-extract`** resuelve todo eso en una librería chica, tipada y agnóstica del proveedor.

---

## 2. API pública propuesta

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
  validators: [
    // Reglas de negocio determinísticas post-extracción
    (doc) => checkLineItemTotals(doc.items),
  ],
});

const result = await extractor.extract({
  file: { buffer, mimeType: "application/pdf" },
  schema: RemitoSchema,
  instructions: "Extraé los datos de este remito agropecuario argentino.",
});

// result.data -> tipado automáticamente como z.infer<typeof RemitoSchema>
// result.confidence -> 0..100
// result.alerts -> alertas de auditoría determinísticas
// result.meta -> { model, latencyMs, attempts, tokens }
```

---

## 3. Arquitectura de carpetas

```text
doc-extract/
├── .github/workflows/
│   └── ci.yml                 # tests + typecheck + build (evals bajo demanda)
├── src/
│   ├── index.ts               # exports públicos
│   ├── extractor.ts           # createExtractor, retries, timeout, metadata
│   ├── provider.ts            # interfaz ExtractionProvider (pluggable)
│   ├── providers/
│   │   ├── gemini.ts          # adaptador @google/genai
│   │   └── mock.ts            # adaptador determinístico para tests
│   ├── scoring.ts             # heurística de confianza + alertas
│   ├── validators.ts          # CUIT argentino, fecha ISO, aritmética de ítems
│   └── eval/
│       ├── runner.ts          # corre un dataset y calcula métricas
│       └── metrics.ts         # exact match, field F1, error numérico %
├── evals/
│   ├── dataset/               # 30-50 comprobantes sintéticos/anonimizados
│   │   ├── manifest.json      # lista de casos + ground truth JSON
│   │   └── samples/           # PNG/PDF sintéticos (¡sin datos reales de clientes!)
│   └── baselines/
│       └── v0.1.0.json        # snapshot de métricas para detectar regresiones
├── tests/
│   ├── extractor.test.ts
│   ├── validators.test.ts
│   └── eval-metrics.test.ts
├── package.json
├── LICENSE                    # MIT
└── README.md
```

---

## 4. El diferencial: suite de evaluación (`evals/`)

Un script `npm run eval` procesa un conjunto de comprobantes sintéticos y genera un reporte en consola/Markdown como este:

| Campo | Exact Match | F1 / Similitud | Notas |
|---|---|---|---|
| `cuit` | 97% | — | Fallos en fotos con ángulo > 20° |
| `fecha` | 95% | — | Confunde `DD/MM` vs `MM/DD` en 2 casos |
| `items.cantidad` | 91% | 94% | Mejoró +6% tras normalizar comas decimales |
| `items.subtotal` | 93% | 96% | 100% de errores detectados por validador aritmético |

> **Tip importante de privacidad:** nunca subas comprobantes reales de clientes al repo público. Generá 30–50 PDFs/imágenes sintéticas con datos ficticios (CUITs de prueba, proveedores inventados) usando un script pequeño.

---

## 5. Plan de implementación (2–3 semanas)

### Semana 1: Core y validadores
- [ ] Definir interfaz `ExtractionProvider` + `mockProvider` + `geminiProvider`.
- [ ] Implementar `createExtractor` con validación Zod, reintentos y `meta` (latencia e intentos).
- [ ] Portar y probar validadores de negocio: formato CUIT (módulo 11), fechas ISO, aritmética de ítems.

### Semana 2: Dataset sintético y runner de evals
- [ ] Crear generador de 30 comprobantes sintéticos (remito, factura, vale de combustible, distintos estilos).
- [ ] Implementar `eval/runner.ts` y `eval/metrics.ts` (exact match, similitud string, error relativo numérico).
- [ ] Correr baseline `v0.1.0` y guardarlo en `evals/baselines/`.

### Semana 3: Publicación e integración real
- [ ] Empaquetar con `tsup` (ESM + CJS + `.d.ts`) y publicar en npm.
- [ ] **Migrar `agroscan-ai`** para que consuma `doc-extract` en lugar de su lógica duplicada.
- [ ] Actualizar el README con tabla de benchmarks reales y badges de CI / npm.

---

## 6. Criterios de éxito ("Terminado")

- Cero dependencia obligatoria de Gemini en el core (el usuario elige el provider).
- 100% de los tests unitarios corren con `mockProvider` sin gastar tokens.
- `agroscan-ai` usa `doc-extract` en producción.
- El README muestra la tabla de métricas de evaluación y cómo correr `npm run eval`.
