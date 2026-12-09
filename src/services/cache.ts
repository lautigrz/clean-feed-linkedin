import type { ClassificationResult } from "../types/classification";

export interface CachedClassificationEntry {
  result: ClassificationResult;
  cachedAt: number;
  lastAccessedAt: number;
}

export interface StorageLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

const CACHE_STORAGE_KEY = "lcf_classification_cache_v1";
const DEFAULT_MAX_ENTRIES = 1000;
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Normalizes post text so trivial whitespace or zero-width changes do not bust cache.
 */
export function normalizePostText(text: string): string {
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Deterministic, fast 64-bit FNV-1a hex hash (dual 32-bit lanes) suitable for browser and Node
 * without async SubtleCrypto overhead on every MutationObserver tick.
 */
export function computePostHash(text: string, authorHeadline = ""): string {
  const normalized = `${normalizePostText(text)}|${normalizePostText(authorHeadline)}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `lcf_${part1}${part2}_${normalized.length.toString(16)}`;
}

function getDefaultChromeStorage(): StorageLike {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    return {
      get: (keys) => chrome.storage.local.get(keys),
      set: (items) => chrome.storage.local.set(items),
      remove: (keys) => chrome.storage.local.remove(keys),
    };
  }
  const memory = new Map<string, unknown>();
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const key of list) {
        if (memory.has(key)) out[key] = memory.get(key);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        memory.set(k, v);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) memory.delete(key);
    },
  };
}

export class ClassificationCache {
  private readonly storage: StorageLike;
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private entries: Record<string, CachedClassificationEntry> = {};
  private loaded = false;

  constructor(options?: {
    storage?: StorageLike;
    maxEntries?: number;
    ttlMs?: number;
  }) {
    this.storage = options?.storage ?? getDefaultChromeStorage();
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const data = await this.storage.get(CACHE_STORAGE_KEY);
    const raw = data[CACHE_STORAGE_KEY];
    if (raw && typeof raw === "object") {
      this.entries = raw as Record<string, CachedClassificationEntry>;
    }
    this.loaded = true;
  }

  async get(hash: string, now = Date.now()): Promise<ClassificationResult | null> {
    await this.ensureLoaded();
    const entry = this.entries[hash];
    if (!entry) return null;

    if (now - entry.cachedAt > this.ttlMs) {
      delete this.entries[hash];
      await this.persist();
      return null;
    }

    entry.lastAccessedAt = now;
    return entry.result;
  }

  async getMany(
    hashes: string[],
    now = Date.now(),
  ): Promise<{
    hits: Record<string, ClassificationResult>;
    misses: string[];
  }> {
    await this.ensureLoaded();
    const hits: Record<string, ClassificationResult> = {};
    const misses: string[] = [];
    let mutated = false;

    for (const hash of hashes) {
      const entry = this.entries[hash];
      if (!entry) {
        misses.push(hash);
        continue;
      }
      if (now - entry.cachedAt > this.ttlMs) {
        delete this.entries[hash];
        misses.push(hash);
        mutated = true;
        continue;
      }
      entry.lastAccessedAt = now;
      hits[hash] = entry.result;
    }

    if (mutated) {
      await this.persist();
    }

    return { hits, misses };
  }

  async setMany(
    items: Record<string, ClassificationResult>,
    now = Date.now(),
  ): Promise<void> {
    await this.ensureLoaded();
    for (const [hash, result] of Object.entries(items)) {
      this.entries[hash] = {
        result,
        cachedAt: now,
        lastAccessedAt: now,
      };
    }
    this.evictIfNeeded(now);
    await this.persist();
  }

  async clear(): Promise<void> {
    this.entries = {};
    this.loaded = true;
    await this.storage.remove(CACHE_STORAGE_KEY);
  }

  async size(): Promise<number> {
    await this.ensureLoaded();
    return Object.keys(this.entries).length;
  }

  private evictIfNeeded(now: number): void {
    for (const [hash, entry] of Object.entries(this.entries)) {
      if (now - entry.cachedAt > this.ttlMs) {
        delete this.entries[hash];
      }
    }

    const keys = Object.keys(this.entries);
    if (keys.length <= this.maxEntries) return;

    const sorted = keys.sort(
      (a, b) => this.entries[a].lastAccessedAt - this.entries[b].lastAccessedAt,
    );
    const excess = keys.length - this.maxEntries;
    for (let i = 0; i < excess; i += 1) {
      delete this.entries[sorted[i]];
    }
  }

  private async persist(): Promise<void> {
    await this.storage.set({ [CACHE_STORAGE_KEY]: this.entries });
  }
}
