export interface FeedObserverOptions {
  debounceMs?: number;
  onFeedMutation: () => void;
  onNavigation?: (url: string) => void;
}

/**
 * Observes LinkedIn feed mutations on document.body (immune to React <main> replacement),
 * listens to passive scroll events for infinite-scroll hydration, and tracks SPA navigation.
 */
export class FeedObserver {
  private readonly debounceMs: number;
  private readonly onFeedMutation: () => void;
  private readonly onNavigation?: (url: string) => void;
  private observer: MutationObserver | null = null;
  private debounceTimer: number | null = null;
  private urlCheckInterval: number | null = null;
  private lastUrl = location.href;
  private readonly handleScroll: () => void;

  constructor(options: FeedObserverOptions) {
    this.debounceMs = options.debounceMs ?? 250;
    this.onFeedMutation = options.onFeedMutation;
    this.onNavigation = options.onNavigation;
    this.handleScroll = () => {
      this.scheduleScan();
    };
  }

  start(): void {
    this.attachObserver();
    window.addEventListener("scroll", this.handleScroll, { passive: true });
    this.scheduleScan();

    // LinkedIn hydrates feed cards asynchronously after document_idle
    window.setTimeout(() => this.onFeedMutation(), 700);
    window.setTimeout(() => this.onFeedMutation(), 2000);

    // LinkedIn is an SPA; track URL changes to rescan when navigating back to /feed/
    this.urlCheckInterval = window.setInterval(() => {
      if (location.href !== this.lastUrl) {
        this.lastUrl = location.href;
        this.onNavigation?.(this.lastUrl);
        this.scheduleScan();
        window.setTimeout(() => this.onFeedMutation(), 800);
      }
    }, 1000);
  }

  stop(): void {
    this.detachObserver();
    window.removeEventListener("scroll", this.handleScroll);
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.urlCheckInterval !== null) {
      window.clearInterval(this.urlCheckInterval);
      this.urlCheckInterval = null;
    }
  }

  private attachObserver(): void {
    const target = document.body ?? document.documentElement;
    this.observer = new MutationObserver((mutations) => {
      let hasRelevantChange = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length === 0) continue;
        for (const node of mutation.addedNodes) {
          if (
            node instanceof HTMLElement &&
            !node.hasAttribute("data-lcf-ui") &&
            !node.closest("[data-lcf-ui]")
          ) {
            hasRelevantChange = true;
            break;
          }
        }
        if (hasRelevantChange) break;
      }

      if (hasRelevantChange) {
        this.scheduleScan();
      }
    });

    this.observer.observe(target, {
      childList: true,
      subtree: true,
    });
  }

  private detachObserver(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  private scheduleScan(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      this.onFeedMutation();
    }, this.debounceMs);
  }
}
