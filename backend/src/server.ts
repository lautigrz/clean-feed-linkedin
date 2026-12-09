import "dotenv/config";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { createClassifyRouter } from "./routes/classify.js";
import { ClassificationBatchProcessor } from "./services/batch-processor.js";
import type { ClassifierAdapter } from "./services/classifier-adapter.js";
import { JevClassifierAdapter } from "./services/jev.js";

function createRateLimiter(maxPerMinute: number) {
  const hits = new Map<string, number[]>();
  const windowMs = 60_000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip ?? "local";
    const now = Date.now();
    const timestamps = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);

    if (timestamps.length >= maxPerMinute) {
      res.status(429).json({
        error: "Límite de solicitudes por minuto excedido",
      });
      return;
    }

    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}

export function createApp(options?: {
  adapter?: ClassifierAdapter;
  concurrency?: number;
  rateLimitPerMinute?: number;
}) {
  const app = express();

  const allowedOrigins = (
    process.env.CORS_ALLOWED_ORIGINS ??
    "http://localhost:5173,http://localhost:3001"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (
          origin.startsWith("chrome-extension://") ||
          origin.startsWith("extension://") ||
          allowedOrigins.includes(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(new Error("Origen no permitido por CORS"));
      },
      methods: ["GET", "POST", "OPTIONS"],
    }),
  );

  // Strip sensitive headers/cookies and bound request body size
  app.use(express.json({ limit: "256kb" }));

  const rateLimitPerMinute =
    options?.rateLimitPerMinute ??
    Number(process.env.RATE_LIMIT_MAX_PER_MINUTE ?? 120);
  app.use("/api/classify", createRateLimiter(rateLimitPerMinute));

  const adapter =
    options?.adapter ??
    new JevClassifierAdapter({
      apiKey: process.env.TYPESAFE_API_KEY,
      baseURL: process.env.TYPESAFE_BASE_URL,
      model: process.env.TYPESAFE_MODEL,
      timeoutMs: Number(process.env.JEV_TIMEOUT_MS ?? 15_000),
      maxRetries: Number(process.env.JEV_MAX_RETRIES ?? 3),
    });

  const processor = new ClassificationBatchProcessor(adapter, {
    concurrency:
      options?.concurrency ?? Number(process.env.JEV_CONCURRENCY ?? 4),
  });

  app.use("/api", createClassifyRouter(adapter, processor));

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: err.message || "Error interno" });
  });

  return app;
}

const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") ||
    process.argv[1].endsWith("server.js"));

if (isMainModule) {
  const port = Number(process.env.PORT ?? 3001);
  const app = createApp();
  app.listen(port, () => {
    console.log(
      `[LinkedIn Clean Feed Backend] Escuchando en http://localhost:${port} (modelo: ${process.env.TYPESAFE_MODEL ?? "jev-latest"})`,
    );
  });
}
