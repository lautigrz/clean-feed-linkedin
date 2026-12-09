import { Router, type Request, type Response } from "express";
import {
  ClassifyBatchRequestSchema,
  PostClassificationInputSchema,
  type ClassifyBatchResponse,
} from "../types/classification.js";
import type { ClassifierAdapter } from "../services/classifier-adapter.js";
import { ClassificationBatchProcessor } from "../services/batch-processor.js";

export function createClassifyRouter(
  adapter: ClassifierAdapter,
  processor: ClassificationBatchProcessor,
): Router {
  const router = Router();

  router.get("/health", async (_req: Request, res: Response) => {
    const health = await adapter.healthCheck();
    res.status(health.ok ? 200 : 503).json({
      ok: health.ok,
      backendReachable: true,
      jevConfigured: health.configured,
      jevConnected: health.connected,
      provider: adapter.providerName,
      model: health.model,
      latencyMs: health.latencyMs,
      error: health.error,
      checkedAt: new Date().toISOString(),
    });
  });

  router.post("/classify", async (req: Request, res: Response) => {
    const parsed = PostClassificationInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Solicitud inválida",
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      const result = await processor.processOne(parsed.data);
      res.json({ id: parsed.data.id, result });
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Error al comunicarse con el motor de clasificación",
      });
    }
  });

  router.post("/classify/batch", async (req: Request, res: Response) => {
    const parsed = ClassifyBatchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Lote de publicaciones inválido",
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      console.log(
        `[LinkedIn Clean Feed Backend] Clasificando lote de ${parsed.data.posts.length} publicación(es)...`,
      );
      const results = await processor.processBatch(parsed.data.posts);
      const okCount = results.filter((r) => Boolean(r.result)).length;
      const errCount = results.length - okCount;
      console.log(
        `[LinkedIn Clean Feed Backend] Lote completado: ${okCount} OK${errCount > 0 ? `, ${errCount} error(es)` : ""}`,
      );
      const payload: ClassifyBatchResponse = {
        results,
        model: adapter.modelName,
      };
      res.json(payload);
    } catch (error) {
      res.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "Error procesando lote de clasificación",
      });
    }
  });

  return router;
}
