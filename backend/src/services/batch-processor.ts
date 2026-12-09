import { createHash } from "node:crypto";
import type {
  ClassificationResult,
  ClassifyBatchResponseItem,
  PostClassificationInput,
} from "../types/classification.js";
import type { ClassifierAdapter } from "./classifier-adapter.js";

interface CacheItem {
  result: ClassificationResult;
  expiresAt: number;
}

export interface BatchProcessorOptions {
  concurrency?: number;
  cacheTtlMs?: number;
  maxCacheSize?: number;
}

function hashInput(input: PostClassificationInput): string {
  const normalized = `${input.text.replace(/\s+/g, " ").trim().toLowerCase()}|${(input.authorHeadline ?? "").trim().toLowerCase()}`;
  return createHash("sha256").update(normalized).digest("hex");
}

/**
 * Processes batches of LinkedIn posts with bounded concurrency and in-memory hash caching
 * (stores only hashes + classification outputs, never raw post bodies).
 */
export class ClassificationBatchProcessor {
  private readonly adapter: ClassifierAdapter;
  private readonly concurrency: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheSize: number;
  private readonly cache = new Map<string, CacheItem>();

  constructor(adapter: ClassifierAdapter, options: BatchProcessorOptions = {}) {
    this.adapter = adapter;
    this.concurrency = Math.max(1, options.concurrency ?? 4);
    this.cacheTtlMs = options.cacheTtlMs ?? 30 * 60 * 1000;
    this.maxCacheSize = options.maxCacheSize ?? 2000;
  }

  async processOne(input: PostClassificationInput): Promise<ClassificationResult> {
    const key = hashInput(input);
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }

    const result = await this.adapter.classifyPost(input);
    this.setCache(key, result, now);
    return result;
  }

  async processBatch(
    posts: PostClassificationInput[],
  ): Promise<ClassifyBatchResponseItem[]> {
    const results: ClassifyBatchResponseItem[] = new Array(posts.length);
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (nextIndex < posts.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        const post = posts[currentIndex];
        try {
          const result = await this.processOne(post);
          results[currentIndex] = { id: post.id, result };
        } catch (error) {
          results[currentIndex] = {
            id: post.id,
            error:
              error instanceof Error
                ? error.message
                : "Error al clasificar publicación",
          };
        }
      }
    };

    const workerCount = Math.min(this.concurrency, posts.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
  }

  private setCache(
    key: string,
    result: ClassificationResult,
    now: number,
  ): void {
    if (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, {
      result,
      expiresAt: now + this.cacheTtlMs,
    });
  }
}
