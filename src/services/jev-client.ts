import {
  ClassificationResultSchema,
  type BackendHealthStatus,
  type ClassificationResult,
  type ClassifyBatchRequestItem,
  type ClassifyBatchResponse,
} from "../types/classification";

export interface JevClientOptions {
  baseUrl: string;
  maxRequestsPerMinute?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

class SlidingWindowRateLimiter {
  private timestamps: number[] = [];
  private limitPerMinute: number;

  constructor(limitPerMinute: number) {
    this.limitPerMinute = Math.max(1, limitPerMinute);
  }

  updateLimit(limitPerMinute: number): void {
    this.limitPerMinute = Math.max(1, limitPerMinute);
  }

  async acquire(): Promise<void> {
    const windowMs = 60_000;
    const now = Date.now();
    this.timestamps = this.timestamps.filter((ts) => now - ts < windowMs);

    if (this.timestamps.length >= this.limitPerMinute) {
      const oldest = this.timestamps[0];
      const waitMs = Math.max(50, windowMs - (now - oldest) + 25);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return this.acquire();
    }

    this.timestamps.push(Date.now());
  }
}

export class JevBackendClient {
  private baseUrl: string;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly rateLimiter: SlidingWindowRateLimiter;

  constructor(options: JevClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 400;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.rateLimiter = new SlidingWindowRateLimiter(
      options.maxRequestsPerMinute ?? 60,
    );
  }

  configure(options: { baseUrl?: string; maxRequestsPerMinute?: number }): void {
    if (options.baseUrl) {
      this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    }
    if (options.maxRequestsPerMinute !== undefined) {
      this.rateLimiter.updateLimit(options.maxRequestsPerMinute);
    }
  }

  async checkHealth(): Promise<BackendHealthStatus> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/api/health`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        return {
          ok: false,
          backendReachable: true,
          jevConfigured: false,
          jevConnected: false,
          error: `Backend respondió con HTTP ${response.status}`,
          checkedAt,
        };
      }

      const data = (await response.json()) as Partial<BackendHealthStatus>;
      return {
        ok: Boolean(data.ok),
        backendReachable: true,
        jevConfigured: Boolean(data.jevConfigured),
        jevConnected: Boolean(data.jevConnected),
        model: data.model,
        latencyMs: data.latencyMs,
        error: data.error,
        checkedAt,
      };
    } catch (error) {
      return {
        ok: false,
        backendReachable: false,
        jevConfigured: false,
        jevConnected: false,
        error:
          error instanceof Error
            ? error.message
            : "No se pudo conectar al backend local",
        checkedAt,
      };
    }
  }

  async classifyBatch(
    items: ClassifyBatchRequestItem[],
  ): Promise<{
    results: Record<string, ClassificationResult>;
    errors: Record<string, string>;
  }> {
    if (items.length === 0) {
      return { results: {}, errors: {} };
    }

    await this.rateLimiter.acquire();

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const response = await this.fetchWithTimeout(
          `${this.baseUrl}/api/classify/batch`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ posts: items }),
          },
        );

        if (response.status === 429 || response.status >= 500) {
          throw new Error(`Retryable HTTP ${response.status}`);
        }

        if (!response.ok) {
          const text = await response.text().catch(() => "");
          throw new Error(
            `HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
          );
        }

        const payload = (await response.json()) as ClassifyBatchResponse;
        const results: Record<string, ClassificationResult> = {};
        const errors: Record<string, string> = {};

        for (const item of payload.results ?? []) {
          if (item.result) {
            const parsed = ClassificationResultSchema.safeParse(item.result);
            if (parsed.success) {
              results[item.id] = parsed.data;
            } else {
              errors[item.id] = "Respuesta de clasificación inválida";
            }
          } else if (item.error) {
            errors[item.id] = item.error;
          }
        }

        return { results, errors };
      } catch (error) {
        lastError = error;
        const isRetryable =
          error instanceof Error &&
          (error.message.startsWith("Retryable HTTP") ||
            error.name === "AbortError" ||
            error.message.includes("Failed to fetch") ||
            error.message.includes("network"));

        if (!isRetryable || attempt === this.maxRetries) {
          break;
        }

        const jitter = Math.random() * 150;
        const delayMs = this.baseBackoffMs * Math.pow(2, attempt) + jitter;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    const message =
      lastError instanceof Error ? lastError.message : "Error desconocido";
    const errors: Record<string, string> = {};
    for (const item of items) {
      errors[item.id] = message;
    }
    return { results: {}, errors };
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
