import { z } from "zod";

export const ComprobanteItemSchema = z.object({
  producto: z.string(),
  cantidad: z.number(),
  precio_unitario: z.number(),
  subtotal: z.number(),
});

export const ComprobanteSchema = z.object({
  tipo: z.enum(["remito", "factura", "vale_combustible"]),
  numero: z.string(),
  proveedor: z.string(),
  cuit: z.string(),
  fecha: z.string(),
  items: z.array(ComprobanteItemSchema),
  total: z.number(),
});

export type Comprobante = z.infer<typeof ComprobanteSchema>;

export interface ManifestCase {
  id: string;
  filename: string;
  mimeType: string;
  expected: Comprobante;
}

export interface EvalManifest {
  version: string;
  description: string;
  generatedAt: string;
  synthetic: true;
  cases: ManifestCase[];
}
