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

function createCollapsedBar(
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

  const button = document.createElement("button");
  button.type = "button";
  button.className = "lcf-hidden-bar__btn";
  button.textContent = "Mostrar";
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onRestore(post.hash);
  });

  bar.appendChild(info);
  bar.appendChild(button);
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
    const bar = createCollapsedBar(post, result, callbacks.onManualRestore);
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
