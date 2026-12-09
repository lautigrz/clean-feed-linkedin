import { describe, expect, it } from "vitest";
import {
  ClassificationCache,
  computePostHash,
  normalizePostText,
  type StorageLike,
} from "../../src/services/cache";
import {
  POST_CATEGORIES,
  type ClassificationResult,
  type PostCategory,
} from "../../src/types/classification";

function createMemoryStorage(): StorageLike {
  const store = new Map<string, unknown>();
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
}

function sampleResult(category: PostCategory = "JOB_OFFER"): ClassificationResult {
  const probabilities = Object.fromEntries(
    POST_CATEGORIES.map((c) => [c, c === category ? 0.9 : 0.01]),
  ) as Record<PostCategory, number>;

  return {
    category,
    is_job: true,
    is_recruiter: false,
    is_remote: true,
    work_modality: "REMOTE",
    has_location: false,
    has_skills: true,
    is_engagement_bait: false,
    professional_value: "high",
    confidence: 0.9,
    reason: "Oferta laboral remota",
    signals: {
      has_active_job_search: 0.9,
      is_recruiter_prob: 0.2,
      is_job_prob: 0.95,
      has_location: 0.1,
      has_skills: 0.85,
      is_engagement_bait: 0.02,
      professional_value_score: 2.8,
      category_probabilities: probabilities,
    },
    model: "jev-latest",
    classified_at: "2026-12-09T10:00:00.000Z",
  };
}

describe("ClassificationCache", () => {
  it("normalizes text and generates identical hashes for whitespace-equivalent posts", () => {
    const a = computePostHash("  Buscamos   Senior Backend\n\tNode.js  ");
    const b = computePostHash("buscamos senior backend node.js");
    expect(a).toBe(b);
    expect(normalizePostText("Hola\u200B  Mundo")).toBe("hola mundo");
  });

  it("stores, retrieves, and expires entries by TTL", async () => {
    const storage = createMemoryStorage();
    const cache = new ClassificationCache({
      storage,
      maxEntries: 10,
      ttlMs: 1000,
    });

    const hash = computePostHash("Hiring remote TypeScript engineer");
    await cache.setMany({ [hash]: sampleResult() }, 10_000);

    const hit = await cache.get(hash, 10_500);
    expect(hit?.category).toBe("JOB_OFFER");

    const expired = await cache.get(hash, 12_000);
    expect(expired).toBeNull();
  });

  it("evicts least recently accessed entries when exceeding maxEntries", async () => {
    const storage = createMemoryStorage();
    const cache = new ClassificationCache({
      storage,
      maxEntries: 2,
      ttlMs: 60_000,
    });

    await cache.setMany({ h1: sampleResult("JOB_OFFER") }, 1000);
    await cache.setMany({ h2: sampleResult("FREELANCE") }, 2000);
    // Access h1 so h2 becomes least recently used
    await cache.get("h1", 2500);
    await cache.setMany({ h3: sampleResult("REMOTE_JOB") }, 3000);

    expect(await cache.size()).toBe(2);
    expect(await cache.get("h1", 3100)).not.toBeNull();
    expect(await cache.get("h2", 3100)).toBeNull();
    expect(await cache.get("h3", 3100)).not.toBeNull();
  });
});
