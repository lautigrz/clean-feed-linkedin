import { computePostHash } from "../services/cache";
import type { ExtractedPost } from "../types/classification";

const POST_CONTAINER_SELECTORS = [
  // Modern LinkedIn SDUI / React feed (2025-2026)
  '[data-view-name="feed-full-update"]',
  '[data-testid="mainFeed"] [role="listitem"]',
  '[data-component-type="LazyColumn"] [role="listitem"]',
  'main [role="list"] > [role="listitem"]',
  // Legacy LinkedIn Ember feed
  'div.feed-shared-update-v2[data-urn^="urn:li:activity:"]',
  'div.feed-shared-update-v2[data-urn^="urn:li:ugcPost:"]',
  'div[data-id^="urn:li:activity:"]',
  'div[data-id^="urn:li:ugcPost:"]',
  'div[role="listitem"][data-urn]',
  'article[data-urn]',
  ".feed-shared-update-v2",
];

const TEXT_BODY_SELECTORS = [
  // Modern LinkedIn SDUI
  '[data-testid="expandable-text-box"]',
  '[data-view-name="feed-commentary"]',
  // Legacy LinkedIn
  ".feed-shared-update-v2__description",
  ".update-components-text",
  ".feed-shared-text",
  '[data-test-id="main-feed-activity-card__commentary"]',
];

const AUTHOR_NAME_SELECTORS = [
  ".update-components-actor__title span[aria-hidden='true']",
  ".update-components-actor__name span[aria-hidden='true']",
  ".feed-shared-actor__name",
  'a[href*="/in/"] span[aria-hidden="true"]',
  'a[href*="/company/"] span[aria-hidden="true"]',
];

const AUTHOR_HEADLINE_SELECTORS = [
  ".update-components-actor__description span[aria-hidden='true']",
  ".update-components-actor__description",
  ".feed-shared-actor__description",
];

const MIN_TEXT_LENGTH = 20;
const MAX_TEXT_LENGTH = 4500;

function cleanText(raw: string): string {
  return raw
    .replace(/\u2026\s*(ver más|see more|más|more)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function queryFirstText(root: Element, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const el = root.querySelector(selector);
    if (el?.textContent && !el.closest("[data-lcf-ui]")) {
      const cleaned = cleanText(el.textContent);
      if (cleaned.length > 1) return cleaned;
    }
  }
  return undefined;
}

function isHiddenByCss(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden";
}

/**
 * Finds visible LinkedIn feed post containers within a root node without touching private APIs.
 * Supports both LinkedIn's modern SDUI feed and legacy Ember DOM.
 */
export function findPostContainers(root: ParentNode = document): HTMLElement[] {
  const seen = new Set<HTMLElement>();

  for (const selector of POST_CONTAINER_SELECTORS) {
    const nodes = root.querySelectorAll<HTMLElement>(selector);
    for (const node of nodes) {
      if (node.closest("[data-lcf-ui]")) continue;
      if (
        node.closest("[data-lcf-managed-root]") &&
        !node.hasAttribute("data-lcf-managed-root")
      ) {
        continue;
      }
      if (isHiddenByCss(node)) continue;
      seen.add(node);
    }
  }

  // Deduplicate ancestors/descendants: prefer the tightest post container that isn't inside another matched post
  const list = Array.from(seen);
  return list.filter(
    (el) => !list.some((other) => other !== el && other.contains(el)),
  );
}

/**
 * Extracts only visible text and minimal public card metadata from a LinkedIn post element.
 */
export function extractPostFromElement(element: HTMLElement): ExtractedPost | null {
  const textParts: string[] = [];

  for (const selector of TEXT_BODY_SELECTORS) {
    const nodes = element.querySelectorAll(selector);
    if (nodes.length > 0) {
      for (const node of nodes) {
        if (node.closest("[data-lcf-ui]")) continue;
        const txt = cleanText(node.textContent ?? "");
        if (txt.length >= 10 && !textParts.includes(txt)) {
          textParts.push(txt);
        }
      }
      if (textParts.length > 0) break;
    }
  }

  // Resilient fallback for obfuscated/SDUI cards without known text testids
  if (textParts.length === 0) {
    const fallbackNodes = element.querySelectorAll('p, span[dir="ltr"], div[dir="ltr"]');
    for (const node of fallbackNodes) {
      if (node.closest("[data-lcf-ui]")) continue;
      if (node.closest("button, nav, header, footer")) continue;
      const txt = cleanText(node.textContent ?? "");
      if (txt.length >= 35 && !textParts.some((prev) => prev.includes(txt) || txt.includes(prev))) {
        textParts.push(txt);
      }
      if (textParts.join(" ").length >= 600) break;
    }
  }

  const combinedText = cleanText(textParts.join("\n")).slice(0, MAX_TEXT_LENGTH);
  if (combinedText.length < MIN_TEXT_LENGTH) {
    return null;
  }

  const authorName = queryFirstText(element, AUTHOR_NAME_SELECTORS)?.slice(0, 80);
  const authorHeadline = queryFirstText(element, AUTHOR_HEADLINE_SELECTORS)?.slice(
    0,
    180,
  );

  const headerText =
    element
      .querySelector('.update-components-header__text-view, [data-view-name="feed-header-text"]')
      ?.textContent?.toLowerCase() ?? "";
  const isRepost =
    headerText.includes("repost") || headerText.includes("compartió");

  const hash = computePostHash(combinedText, authorHeadline ?? "");
  const snippet =
    combinedText.length > 120
      ? `${combinedText.slice(0, 117).trimEnd()}...`
      : combinedText;

  return {
    hash,
    text: combinedText,
    authorName,
    authorHeadline,
    isRepost,
    snippet,
  };
}
