import { ClassificationCache } from "../services/cache";
import { isJobOpportunity } from "../services/classifier";
import { JevBackendClient } from "../services/jev-client";
import type {
  ClassificationResult,
  ClassifyBatchRequestItem,
  ExtractedPost,
} from "../types/classification";
import type {
  ClassifyPostsResponse,
  ExtensionMessage,
  HealthResponse,
  HiddenPostsResponse,
  SettingsResponse,
  StatsResponse,
} from "../types/messages";
import {
  DEFAULT_CUSTOM_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  type ExtensionSettings,
  type FeedStats,
  type HiddenPostRecord,
} from "../types/settings";

const SETTINGS_KEY = "lcf_settings_v1";
const STATS_KEY = "lcf_stats_v1";
const HIDDEN_POSTS_KEY = "lcf_hidden_posts_v1";
const MAX_HIDDEN_HISTORY = 100;
const MAX_BATCH_SIZE = 8;
const MAX_INFLIGHT_BATCHES = 2;

const cache = new ClassificationCache();
const client = new JevBackendClient({
  baseUrl: DEFAULT_SETTINGS.backendUrl,
  maxRequestsPerMinute: DEFAULT_SETTINGS.maxRequestsPerMinute,
});

// Deduplicate concurrent classification calls for the exact same post hash
const inflightByHash = new Map<string, Promise<ClassificationResult | null>>();

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const saved = stored[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    customCategories: {
      ...DEFAULT_CUSTOM_CATEGORIES,
      ...(saved?.customCategories ?? {}),
    },
  };
}

async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await getSettings();
  const next: ExtensionSettings = {
    ...current,
    ...partial,
    customCategories: {
      ...current.customCategories,
      ...(partial.customCategories ?? {}),
    },
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  client.configure({
    baseUrl: next.backendUrl,
    maxRequestsPerMinute: next.maxRequestsPerMinute,
  });

  // Notify open LinkedIn tabs so feed updates immediately without re-calling Jev
  const tabs = await chrome.tabs.query({ url: "https://www.linkedin.com/*" });
  for (const tab of tabs) {
    if (tab.id !== undefined) {
      chrome.tabs
        .sendMessage(tab.id, {
          type: "SETTINGS_CHANGED",
          settings: next,
        } satisfies ExtensionMessage)
        .catch(() => {});
    }
  }
  return next;
}

async function getStats(): Promise<FeedStats> {
  const stored = await chrome.storage.local.get(STATS_KEY);
  return {
    ...DEFAULT_STATS,
    ...(stored[STATS_KEY] as Partial<FeedStats> | undefined),
  };
}

async function updateStats(
  updater: (current: FeedStats) => FeedStats,
): Promise<FeedStats> {
  const current = await getStats();
  const next = updater(current);
  next.lastUpdatedAt = new Date().toISOString();
  await chrome.storage.local.set({ [STATS_KEY]: next });
  return next;
}

async function getHiddenPosts(): Promise<HiddenPostRecord[]> {
  const stored = await chrome.storage.local.get(HIDDEN_POSTS_KEY);
  const raw = stored[HIDDEN_POSTS_KEY];
  return Array.isArray(raw) ? (raw as HiddenPostRecord[]) : [];
}

async function recordHiddenPost(record: HiddenPostRecord): Promise<void> {
  const list = await getHiddenPosts();
  const existingIdx = list.findIndex((item) => item.hash === record.hash);
  if (existingIdx >= 0) {
    const wasRestored = list[existingIdx].restored;
    list[existingIdx] = { ...record, restored: false };
    if (wasRestored) {
      await updateStats((stats) => ({
        ...stats,
        hidden: stats.hidden + 1,
      }));
    }
  } else {
    list.unshift({ ...record, restored: false });
    await updateStats((stats) => ({
      ...stats,
      hidden: stats.hidden + 1,
    }));
  }
  await chrome.storage.local.set({
    [HIDDEN_POSTS_KEY]: list.slice(0, MAX_HIDDEN_HISTORY),
  });
}

async function restoreHiddenPost(hash: string): Promise<void> {
  const list = await getHiddenPosts();
  let changed = false;
  const updated = list.map((item) => {
    if (item.hash === hash && !item.restored) {
      changed = true;
      return { ...item, restored: true };
    }
    return item;
  });

  if (changed) {
    await chrome.storage.local.set({ [HIDDEN_POSTS_KEY]: updated });
    await updateStats((stats) => ({
      ...stats,
      hidden: Math.max(0, stats.hidden - 1),
    }));
  }

  const tabs = await chrome.tabs.query({ url: "https://www.linkedin.com/*" });
  for (const tab of tabs) {
    if (tab.id !== undefined) {
      chrome.tabs
        .sendMessage(tab.id, {
          type: "RESTORE_POST_IN_TAB",
          hash,
        } satisfies ExtensionMessage)
        .catch(() => {});
    }
  }
}

async function classifyPosts(
  posts: ExtractedPost[],
): Promise<ClassifyPostsResponse> {
  const settings = await getSettings();
  client.configure({
    baseUrl: settings.backendUrl,
    maxRequestsPerMinute: settings.maxRequestsPerMinute,
  });

  const uniquePosts = new Map<string, ExtractedPost>();
  for (const post of posts) {
    if (!uniquePosts.has(post.hash)) {
      uniquePosts.set(post.hash, post);
    }
  }

  const hashes = Array.from(uniquePosts.keys());
  const { hits, misses } = await cache.getMany(hashes);

  const results: Record<string, ClassificationResult> = { ...hits };
  const errors: Record<string, string> = {};

  if (Object.keys(hits).length > 0) {
    await updateStats((stats) => ({
      ...stats,
      cacheHits: stats.cacheHits + Object.keys(hits).length,
    }));
  }

  const toFetch: ExtractedPost[] = [];
  const waitingPromises: Array<{ hash: string; promise: Promise<ClassificationResult | null> }> = [];

  for (const hash of misses) {
    const inflight = inflightByHash.get(hash);
    if (inflight) {
      waitingPromises.push({ hash, promise: inflight });
    } else {
      const post = uniquePosts.get(hash);
      if (post) toFetch.push(post);
    }
  }

  // Split into bounded batches and run with limited concurrency
  const batches: ExtractedPost[][] = [];
  for (let i = 0; i < toFetch.length; i += MAX_BATCH_SIZE) {
    batches.push(toFetch.slice(i, i + MAX_BATCH_SIZE));
  }

  const batchResolvers = new Map<
    string,
    (value: ClassificationResult | null) => void
  >();

  for (const post of toFetch) {
    const promise = new Promise<ClassificationResult | null>((resolve) => {
      batchResolvers.set(post.hash, resolve);
    });
    inflightByHash.set(post.hash, promise);
  }

  let batchIdx = 0;
  const newlyClassified: Record<string, ClassificationResult> = {};

  const runWorker = async (): Promise<void> => {
    while (batchIdx < batches.length) {
      const batch = batches[batchIdx];
      batchIdx += 1;

      const payload: ClassifyBatchRequestItem[] = batch.map((post) => ({
        id: post.hash,
        text: post.text,
        authorHeadline: post.authorHeadline,
        isRepost: post.isRepost,
      }));

      try {
        const response = await client.classifyBatch(payload);
        for (const post of batch) {
          const res = response.results[post.hash] ?? null;
          if (res) {
            results[post.hash] = res;
            newlyClassified[post.hash] = res;
          } else if (response.errors[post.hash]) {
            errors[post.hash] = response.errors[post.hash];
          }
          batchResolvers.get(post.hash)?.(res);
          inflightByHash.delete(post.hash);
        }
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : "Error de comunicación";
        for (const post of batch) {
          errors[post.hash] = msg;
          batchResolvers.get(post.hash)?.(null);
          inflightByHash.delete(post.hash);
        }
      }
    }
  };

  if (batches.length > 0) {
    const workerCount = Math.min(MAX_INFLIGHT_BATCHES, batches.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  }

  for (const item of waitingPromises) {
    const res = await item.promise;
    if (res) {
      results[item.hash] = res;
    }
  }

  const newValues = Object.values(newlyClassified);
  if (newValues.length > 0) {
    await cache.setMany(newlyClassified);
    const jobsIncrement = newValues.filter((res) => isJobOpportunity(res)).length;
    const batchInputTokens = newValues.reduce(
      (sum, res) => sum + (res.usage?.input_tokens ?? 0),
      0,
    );
    const batchOutputTokens = newValues.reduce(
      (sum, res) => sum + (res.usage?.output_tokens ?? 0),
      0,
    );
    const batchCostUsd = newValues.reduce(
      (sum, res) => sum + (res.usage?.estimated_cost_usd ?? 0),
      0,
    );
    const batchLatencyMs = newValues.reduce(
      (sum, res) => sum + (res.usage?.latency_ms ?? 0),
      0,
    );
    const todayKey = new Date().toISOString().slice(0, 10);

    await updateStats((stats) => {
      const sameDay = stats.todayDate === todayKey;
      return {
        ...stats,
        analyzed: stats.analyzed + newValues.length,
        jobsFound: stats.jobsFound + jobsIncrement,
        apiCalls: stats.apiCalls + newValues.length,
        totalInputTokens: stats.totalInputTokens + batchInputTokens,
        totalOutputTokens: stats.totalOutputTokens + batchOutputTokens,
        estimatedCostUsd: Number(
          (stats.estimatedCostUsd + batchCostUsd).toFixed(8),
        ),
        totalLatencyMs: stats.totalLatencyMs + batchLatencyMs,
        todayDate: todayKey,
        todayInputTokens:
          (sameDay ? stats.todayInputTokens : 0) + batchInputTokens,
        todayCostUsd: Number(
          ((sameDay ? stats.todayCostUsd : 0) + batchCostUsd).toFixed(8),
        ),
        todayApiCalls: (sameDay ? stats.todayApiCalls : 0) + newValues.length,
      };
    });
  }

  return {
    ok: Object.keys(results).length > 0 || Object.keys(errors).length === 0,
    results,
    errors: Object.keys(errors).length > 0 ? errors : undefined,
  };
}

async function handleMessage(
  message: ExtensionMessage,
): Promise<
  | ClassifyPostsResponse
  | SettingsResponse
  | StatsResponse
  | HealthResponse
  | HiddenPostsResponse
  | { ok: boolean }
> {
  switch (message.type) {
    case "CLASSIFY_POSTS":
      return classifyPosts(message.posts);

    case "GET_SETTINGS": {
      const settings = await getSettings();
      return { ok: true, settings };
    }

    case "UPDATE_SETTINGS": {
      const settings = await saveSettings(message.settings);
      return { ok: true, settings };
    }

    case "GET_STATS": {
      const stats = await getStats();
      return { ok: true, stats };
    }

    case "RESET_STATS": {
      await chrome.storage.local.set({
        [STATS_KEY]: { ...DEFAULT_STATS, lastUpdatedAt: new Date().toISOString() },
      });
      return { ok: true, stats: await getStats() };
    }

    case "GET_HEALTH": {
      const settings = await getSettings();
      client.configure({
        baseUrl: settings.backendUrl,
        maxRequestsPerMinute: settings.maxRequestsPerMinute,
      });
      const health = await client.checkHealth();
      return { ok: health.ok, health };
    }

    case "GET_HIDDEN_POSTS": {
      const posts = await getHiddenPosts();
      return { ok: true, posts };
    }

    case "RECORD_HIDDEN_POST": {
      await recordHiddenPost(message.record);
      return { ok: true };
    }

    case "RESTORE_POST": {
      await restoreHiddenPost(message.hash);
      return { ok: true };
    }

    case "CLEAR_CACHE": {
      await cache.clear();
      return { ok: true };
    }

    default:
      return { ok: false };
  }
}

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, _sender, sendResponse) => {
    handleMessage(message)
      .then((response) => sendResponse(response))
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : "Error interno",
        });
      });
    return true;
  },
);
