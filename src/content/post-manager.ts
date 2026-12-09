import type {
  ClassificationResult,
  ExtractedPost,
} from "../types/classification";
import type {
  ClassifyPostsResponse,
  ExtensionMessage,
} from "../types/messages";
import type { ExtensionSettings } from "../types/settings";
import { extractPostFromElement, findPostContainers } from "./extractor";
import { applyPostFilter, clearPostFilter } from "./feed-filter";

interface ManagedPost {
  element: HTMLElement;
  post: ExtractedPost;
  result?: ClassificationResult;
  status: "pending" | "classified" | "failed";
}

const BATCH_FLUSH_DELAY_MS = 280;
const MAX_PENDING_BATCH = 8;

export class PostManager {
  private settings: ExtensionSettings;
  private readonly managedByElement = new WeakMap<HTMLElement, ManagedPost>();
  private readonly elementsByHash = new Map<string, Set<HTMLElement>>();
  private readonly resultsByHash = new Map<string, ClassificationResult>();
  private readonly manuallyRestoredHashes = new Set<string>();
  private readonly pendingQueue = new Map<string, ExtractedPost>();
  private flushTimer: number | null = null;

  constructor(initialSettings: ExtensionSettings) {
    this.settings = initialSettings;
  }

  updateSettings(nextSettings: ExtensionSettings): void {
    this.settings = nextSettings;
    this.reapplyAll();
  }

  restoreByHash(hash: string): void {
    this.manuallyRestoredHashes.add(hash);
    const elements = this.elementsByHash.get(hash);
    const result = this.resultsByHash.get(hash);
    if (!elements || !result) return;

    for (const element of elements) {
      const managed = this.managedByElement.get(element);
      if (managed) {
        applyPostFilter(
          element,
          managed.post,
          result,
          this.settings,
          true,
          this.getCallbacks(),
        );
      }
    }
  }

  rehideByHash(hash: string): void {
    this.manuallyRestoredHashes.delete(hash);
    const elements = this.elementsByHash.get(hash);
    const result = this.resultsByHash.get(hash);
    if (!elements || !result) return;

    for (const element of elements) {
      const managed = this.managedByElement.get(element);
      if (managed) {
        applyPostFilter(
          element,
          managed.post,
          result,
          this.settings,
          false,
          this.getCallbacks(),
        );
      }
    }
  }

  scanFeed(): void {
    if (!this.settings.enabled) {
      return;
    }

    const containers = findPostContainers(document);
    let queuedAny = false;

    for (const element of containers) {
      const existing = this.managedByElement.get(element);
      const post = extractPostFromElement(element);
      if (!post) continue;

      if (existing && existing.post.hash === post.hash) {
        continue;
      }

      if (existing && existing.post.hash !== post.hash) {
        // Element was recycled by LinkedIn virtual list with a new post
        this.elementsByHash.get(existing.post.hash)?.delete(element);
      }

      element.setAttribute("data-lcf-managed-root", "true");
      element.setAttribute("data-lcf-hash", post.hash);

      let set = this.elementsByHash.get(post.hash);
      if (!set) {
        set = new Set();
        this.elementsByHash.set(post.hash, set);
      }
      set.add(element);

      const knownResult = this.resultsByHash.get(post.hash);
      if (knownResult) {
        const managed: ManagedPost = {
          element,
          post,
          result: knownResult,
          status: "classified",
        };
        this.managedByElement.set(element, managed);
        applyPostFilter(
          element,
          post,
          knownResult,
          this.settings,
          this.manuallyRestoredHashes.has(post.hash),
          this.getCallbacks(),
        );
        continue;
      }

      const managed: ManagedPost = {
        element,
        post,
        status: "pending",
      };
      this.managedByElement.set(element, managed);
      this.pendingQueue.set(post.hash, post);
      queuedAny = true;
    }

    if (queuedAny) {
      this.scheduleFlush();
    }
  }

  reapplyAll(): void {
    for (const [hash, elements] of this.elementsByHash.entries()) {
      const result = this.resultsByHash.get(hash);
      for (const element of elements) {
        if (!document.contains(element)) {
          elements.delete(element);
          continue;
        }
        if (!this.settings.enabled) {
          clearPostFilter(element);
          continue;
        }
        const managed = this.managedByElement.get(element);
        if (managed && result) {
          applyPostFilter(
            element,
            managed.post,
            result,
            this.settings,
            this.manuallyRestoredHashes.has(hash),
            this.getCallbacks(),
          );
        }
      }
    }

    if (this.settings.enabled) {
      this.scanFeed();
    }
  }

  private scheduleFlush(): void {
    if (this.pendingQueue.size >= MAX_PENDING_BATCH) {
      if (this.flushTimer !== null) {
        window.clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      void this.flushPending();
      return;
    }

    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      void this.flushPending();
    }, BATCH_FLUSH_DELAY_MS);
  }

  private async flushPending(): Promise<void> {
    if (this.pendingQueue.size === 0) return;

    const batch = Array.from(this.pendingQueue.values()).slice(
      0,
      MAX_PENDING_BATCH,
    );
    for (const item of batch) {
      this.pendingQueue.delete(item.hash);
    }

    if (this.pendingQueue.size > 0) {
      this.scheduleFlush();
    }

    try {
      console.info(
        `[LinkedIn Clean Feed] Enviando lote de ${batch.length} publicación(es) para clasificación...`,
      );
      const response = (await chrome.runtime.sendMessage({
        type: "CLASSIFY_POSTS",
        posts: batch,
      } satisfies ExtensionMessage)) as ClassifyPostsResponse | undefined;

      if (!response?.results) {
        console.warn(
          "[LinkedIn Clean Feed] Sin resultados del servicio de clasificación:",
          response?.errors,
        );
        return;
      }

      if (response.errors && Object.keys(response.errors).length > 0) {
        console.warn(
          "[LinkedIn Clean Feed] Errores parciales de clasificación:",
          response.errors,
        );
      }

      for (const post of batch) {
        const result = response.results[post.hash];
        const elements = this.elementsByHash.get(post.hash);
        if (!elements) continue;

        if (!result) {
          // Failsafe: keep post visible if Jev/backend fails
          for (const el of elements) {
            const managed = this.managedByElement.get(el);
            if (managed) managed.status = "failed";
          }
          continue;
        }

        this.resultsByHash.set(post.hash, result);
        for (const el of elements) {
          if (!document.contains(el)) {
            elements.delete(el);
            continue;
          }
          const managed = this.managedByElement.get(el);
          if (managed) {
            managed.result = result;
            managed.status = "classified";
            applyPostFilter(
              el,
              managed.post,
              result,
              this.settings,
              this.manuallyRestoredHashes.has(post.hash),
              this.getCallbacks(),
            );
          }
        }
      }
    } catch (error) {
      console.warn(
        "[LinkedIn Clean Feed] Error comunicando con el service worker (conservando publicaciones por seguridad):",
        error,
      );
    }
  }

  private getCallbacks() {
    return {
      onManualRestore: (hash: string) => {
        this.restoreByHash(hash);
        chrome.runtime
          .sendMessage({
            type: "RESTORE_POST",
            hash,
          } satisfies ExtensionMessage)
          .catch(() => {});
      },
      onManualRehide: (hash: string) => {
        this.rehideByHash(hash);
      },
      onPostHidden: (post: ExtractedPost, result: ClassificationResult) => {
        chrome.runtime
          .sendMessage({
            type: "RECORD_HIDDEN_POST",
            record: {
              hash: post.hash,
              snippet: post.snippet,
              authorName: post.authorName,
              category: result.category,
              reason: result.reason,
              confidence: result.confidence,
              hiddenAt: new Date().toISOString(),
              restored: false,
            },
          } satisfies ExtensionMessage)
          .catch(() => {});
      },
    };
  }
}
