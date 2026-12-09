import {
  evaluateFilterDecision,
  type FilterDecision,
} from "../services/classifier";
import {
  CATEGORY_LABELS,
  type ClassificationResult,
  type ExtractedPost,
} from "../types/classification";
import type { ExtensionSettings } from "../types/settings";

const BADGE_ATTR = "data-lcf-badge";
const BAR_ATTR = "data-lcf-hidden-bar";

export interface ApplyFilterCallbacks {
  onManualRestore: (hash: string) => void;
  onManualRehide: (hash: string) => void;
  onPostHidden: (post: ExtractedPost, result: ClassificationResult) => void;
}

function removeInjectedUi(element: HTMLElement): void {
  element.querySelectorAll(`[${BADGE_ATTR}]`).forEach((node) => node.remove());
  element.querySelectorAll(`[${BAR_ATTR}]`).forEach((node) => node.remove());
  element.classList.remove("lcf-post-collapsed");
}

function createReasonBadge(
  decision: FilterDecision,
  result: ClassificationResult,
  rehideAction?: () => void,
): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.setAttribute("data-lcf-ui", "true");
  wrapper.setAttribute(BADGE_ATTR, "true");
  wrapper.className = rehideAction
    ? "lcf-badge-row lcf-badge-row--restored"
    : decision.isJobOpportunity
      ? "lcf-badge-row lcf-badge-row--job"
      : "lcf-badge-row";

  const left = document.createElement("div");
  left.className = "lcf-badge-left";

  const pill = document.createElement("span");
  pill.className = rehideAction
    ? "lcf-badge lcf-badge--restored"
    : decision.isJobOpportunity
      ? "lcf-badge lcf-badge--job"
      : "lcf-badge";
  pill.textContent = decision.badgeText ?? CATEGORY_LABELS[result.category];
  pill.title = `${result.reason} (Confianza: ${Math.round(result.confidence * 100)}%)`;

  const meta = document.createElement("span");
  meta.className = "lcf-badge-reason";
  meta.textContent = result.reason;

  left.appendChild(pill);
  left.appendChild(meta);
  wrapper.appendChild(left);

  if (rehideAction) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lcf-rehide-btn";
    btn.textContent = "Ocultar de nuevo";
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      rehideAction();
    });
    wrapper.appendChild(btn);
  }

  return wrapper;
}

const DISMISS_BUTTON_SELECTORS = [
  'button[aria-label*="no me interesa" i]',
  'button[aria-label*="not interested" i]',
  'button[aria-label*="descartar" i]',
  'button[aria-label*="dismiss" i]',
  'button[aria-label*="ocultar" i]',
  'button[aria-label*="hide" i]',
  'button[data-view-name*="dismiss" i]',
  'button[data-view-name*="hide" i]',
];

const CONTROL_MENU_SELECTORS = [
  'button[aria-label*="menú de control" i]',
  'button[aria-label*="control menu" i]',
  'button[aria-label*="más acciones" i]',
  'button[aria-label*="more actions" i]',
  'button[aria-label*="más opciones" i]',
  'button[aria-label*="more options" i]',
  'button[data-view-name*="control-menu" i]',
  'button[aria-haspopup="menu"]',
  'button[aria-haspopup="true"]',
  ".feed-shared-control-menu__trigger",
];

const NOT_INTERESTED_PATTERNS = [
  /no me interesa/i,
  /not interested/i,
  /no quiero ver esto/i,
  /don['’]t want to see this/i,
  /ver menos/i,
  /show less/i,
  /ocultar esta publicaci/i,
  /hide this post/i,
];

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function findButtonByIcon(
  element: HTMLElement,
  iconSubstrings: string[],
): HTMLElement | null {
  const buttons = element.querySelectorAll<HTMLElement>("button");
  for (const btn of buttons) {
    if (btn.closest("[data-lcf-ui]")) continue;
    const svg = btn.querySelector("svg, li-icon");
    if (!svg) continue;
    const attrs = [
      svg.getAttribute("data-test-icon") ?? "",
      svg.getAttribute("id") ?? "",
      svg.getAttribute("type") ?? "",
      svg.getAttribute("aria-label") ?? "",
      btn.getAttribute("aria-label") ?? "",
    ]
      .join(" ")
      .toLowerCase();
    if (iconSubstrings.some((sub) => attrs.includes(sub))) {
      return btn;
    }
  }
  return null;
}

function findNotInterestedMenuItem(): HTMLElement | null {
  const containers = document.querySelectorAll<HTMLElement>(
    '[role="menu"], [role="listbox"], [role="dialog"], .artdeco-dropdown__content, .feed-shared-control-menu__content, [data-view-name*="menu" i], [popover]',
  );

  const searchIn = (root: ParentNode): HTMLElement | null => {
    const items = root.querySelectorAll<HTMLElement>(
      '[role="menuitem"], [role="option"], [role="button"], button, a, li',
    );
    for (const item of items) {
      if (item.closest("[data-lcf-ui]")) continue;
      const text = (item.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 140) continue;
      if (NOT_INTERESTED_PATTERNS.some((pattern) => pattern.test(text))) {
        return item;
      }
    }
    return null;
  };

  for (const container of containers) {
    if (container.closest("[data-lcf-ui]")) continue;
    const style = window.getComputedStyle(container);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const found = searchIn(container);
    if (found) return found;
  }

  // Fallback across visible menuitem/option elements anywhere in document
  const globalItems = document.querySelectorAll<HTMLElement>(
    '[role="menuitem"], [role="option"], .artdeco-dropdown__item',
  );
  for (const item of globalItems) {
    if (item.closest("[data-lcf-ui]")) continue;
    const text = (item.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text && text.length <= 140 && NOT_INTERESTED_PATTERNS.some((p) => p.test(text))) {
      return item;
    }
  }

  return null;
}

/**
 * Manual, user-initiated helper that triggers LinkedIn's native "Not interested" / dismiss
 * action for a single post when the user explicitly clicks the button.
 */
async function triggerNativeNotInterested(element: HTMLElement): Promise<boolean> {
  const wasCollapsed = element.classList.contains("lcf-post-collapsed");

  // 1) Try direct dismiss / "X" button on the card if present
  let directDismiss: HTMLElement | null = null;
  for (const selector of DISMISS_BUTTON_SELECTORS) {
    const btn = element.querySelector<HTMLElement>(selector);
    if (btn && !btn.closest("[data-lcf-ui]")) {
      directDismiss = btn;
      break;
    }
  }
  if (!directDismiss) {
    directDismiss = findButtonByIcon(element, ["close-small", "close-medium"]);
  }

  if (directDismiss) {
    if (wasCollapsed) element.classList.remove("lcf-post-collapsed");
    directDismiss.click();
    await waitMs(80);
    if (wasCollapsed && document.contains(element)) {
      element.classList.add("lcf-post-collapsed");
    }
    return true;
  }

  // 2) Try opening the native "..." control menu and selecting "No me interesa" / "Not interested"
  let menuTrigger: HTMLElement | null = null;
  for (const selector of CONTROL_MENU_SELECTORS) {
    const btn = element.querySelector<HTMLElement>(selector);
    if (btn && !btn.closest("[data-lcf-ui]")) {
      menuTrigger = btn;
      break;
    }
  }
  if (!menuTrigger) {
    menuTrigger = findButtonByIcon(element, ["overflow", "ellipsis", "more"]);
  }

  if (!menuTrigger) {
    const labels = Array.from(element.querySelectorAll("button"))
      .filter((b) => !b.closest("[data-lcf-ui]"))
      .map((b) => b.getAttribute("aria-label") || b.textContent?.trim())
      .filter(Boolean)
      .slice(0, 8);
    console.info(
      "[LinkedIn Clean Feed] No se encontró botón de menú/descarte en esta tarjeta. Botones detectados:",
      labels,
    );
    return false;
  }

  if (wasCollapsed) {
    element.classList.remove("lcf-post-collapsed");
  }

  menuTrigger.click();

  for (let attempt = 0; attempt < 6; attempt += 1) {
    await waitMs(140);
    const menuItem = findNotInterestedMenuItem();
    if (menuItem) {
      menuItem.click();
      await waitMs(120);
      if (wasCollapsed && document.contains(element)) {
        element.classList.add("lcf-post-collapsed");
      }
      return true;
    }
  }

  // Close menu if option wasn't found and keep card collapsed
  menuTrigger.click();
  if (wasCollapsed && document.contains(element)) {
    element.classList.add("lcf-post-collapsed");
  }
  return false;
}

function createCollapsedBar(
  element: HTMLElement,
  post: ExtractedPost,
  result: ClassificationResult,
  onRestore: (hash: string) => void,
): HTMLElement {
  const bar = document.createElement("div");
  bar.setAttribute("data-lcf-ui", "true");
  bar.setAttribute(BAR_ATTR, "true");
  bar.className = "lcf-hidden-bar";

  const info = document.createElement("div");
  info.className = "lcf-hidden-bar__info";

  const tag = document.createElement("span");
  tag.className = "lcf-hidden-bar__tag";
  tag.textContent = CATEGORY_LABELS[result.category];

  const text = document.createElement("span");
  text.className = "lcf-hidden-bar__text";
  text.textContent = `Ocultada por Clean Feed · ${result.reason}`;
  text.title = post.snippet;

  info.appendChild(tag);
  info.appendChild(text);

  const actions = document.createElement("div");
  actions.className = "lcf-hidden-bar__actions";

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "lcf-hidden-bar__btn lcf-hidden-bar__btn--dismiss";
  dismissBtn.textContent = "No me interesa";
  dismissBtn.title =
    "Envía 'No me interesa' a LinkedIn para entrenar tu feed (acción manual)";
  dismissBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    dismissBtn.disabled = true;
    dismissBtn.textContent = "Marcando...";
    void triggerNativeNotInterested(element).then((ok) => {
      if (ok) {
        dismissBtn.textContent = "Marcado ✓";
        dismissBtn.classList.add("lcf-hidden-bar__btn--done");
      } else {
        dismissBtn.textContent = "No disponible";
        window.setTimeout(() => {
          dismissBtn.disabled = false;
          dismissBtn.textContent = "No me interesa";
        }, 2000);
      }
    });
  });

  const button = document.createElement("button");
  button.type = "button";
  button.className = "lcf-hidden-bar__btn";
  button.textContent = "Mostrar";
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onRestore(post.hash);
  });

  actions.appendChild(dismissBtn);
  actions.appendChild(button);

  bar.appendChild(info);
  bar.appendChild(actions);
  return bar;
}

/**
 * Applies show/hide state to a LinkedIn post element without flicker or scroll jumps.
 */
export function applyPostFilter(
  element: HTMLElement,
  post: ExtractedPost,
  result: ClassificationResult,
  settings: ExtensionSettings,
  isManuallyRestored: boolean,
  callbacks: ApplyFilterCallbacks,
): FilterDecision {
  const decision = evaluateFilterDecision(result, settings);

  window.requestAnimationFrame(() => {
    removeInjectedUi(element);

    if (!settings.enabled || decision.show || isManuallyRestored) {
      element.setAttribute("data-lcf-state", "shown");
      const wasHiddenAndRestored =
        settings.enabled && !decision.show && isManuallyRestored;
      if (wasHiddenAndRestored) {
        const badge = createReasonBadge(decision, result, () =>
          callbacks.onManualRehide(post.hash),
        );
        element.insertBefore(badge, element.firstChild);
      } else if (settings.enabled && settings.showReasonBadges) {
        const badge = createReasonBadge(decision, result);
        element.insertBefore(badge, element.firstChild);
      }
      return;
    }

    // Collapse the post into a clean 1-line recoverable bar
    element.setAttribute("data-lcf-state", "hidden");
    element.classList.add("lcf-post-collapsed");
    const bar = createCollapsedBar(
      element,
      post,
      result,
      callbacks.onManualRestore,
    );
    element.insertBefore(bar, element.firstChild);
  });

  if (settings.enabled && !decision.show && !isManuallyRestored) {
    callbacks.onPostHidden(post, result);
  }

  return decision;
}

export function clearPostFilter(element: HTMLElement): void {
  window.requestAnimationFrame(() => {
    removeInjectedUi(element);
    element.removeAttribute("data-lcf-state");
  });
}
