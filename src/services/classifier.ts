import {
  CATEGORY_LABELS,
  JOB_OPPORTUNITY_CATEGORIES,
  type ClassificationResult,
  type PostCategory,
} from "../types/classification";
import type { ExtensionSettings } from "../types/settings";

export interface FilterDecision {
  show: boolean;
  reason: string;
  badgeText?: string;
  isJobOpportunity: boolean;
}

const STRICT_ALLOWED_CATEGORIES: ReadonlySet<PostCategory> = new Set([
  "JOB_OFFER",
  "RECRUITER_SEARCH",
  "FREELANCE",
  "REMOTE_JOB",
]);

const PROFESSIONAL_ALLOWED_CATEGORIES: ReadonlySet<PostCategory> = new Set([
  "JOB_OFFER",
  "RECRUITER_SEARCH",
  "FREELANCE",
  "REMOTE_JOB",
  "TECHNICAL_CONTENT",
  "CAREER_ADVICE",
]);

const PROFESSIONAL_HIDDEN_CATEGORIES: ReadonlySet<PostCategory> = new Set([
  "ENGAGEMENT_BAIT",
  "MOTIVATIONAL",
  "SELF_PROMOTION",
  "AI_GENERATED_SPAM",
  "OTHER",
]);

export function isJobOpportunity(result: ClassificationResult): boolean {
  return (
    JOB_OPPORTUNITY_CATEGORIES.has(result.category) ||
    (result.is_job && result.signals.is_job_prob >= 0.65) ||
    (result.is_recruiter && result.signals.has_active_job_search >= 0.65)
  );
}

export function buildBadgeText(result: ClassificationResult): string {
  const base = CATEGORY_LABELS[result.category];
  if (result.is_remote && result.category !== "REMOTE_JOB") {
    return `${base} · Remoto`;
  }
  if (result.is_recruiter && result.category !== "RECRUITER_SEARCH") {
    return `${base} · Recruiter`;
  }
  return base;
}

function getNoiseProbabilitySum(result: ClassificationResult): number {
  let sum = 0;
  for (const cat of PROFESSIONAL_HIDDEN_CATEGORIES) {
    sum += result.signals.category_probabilities[cat] ?? 0;
  }
  return sum;
}

/**
 * Determines whether a low-confidence single-category prediction is still clearly non-job noise
 * (e.g. probability split between SELF_PROMOTION and ENGAGEMENT_BAIT across 11 classes).
 */
function isClearlyNonJobNoise(
  result: ClassificationResult,
  settings: ExtensionSettings,
): boolean {
  if (settings.mode === "custom") return false;

  // Explicit engagement bait (including job-themed bait like "comment 'CV' to get...")
  // should never be rescued unless there is an overwhelmingly concrete job signal.
  if (
    (result.category === "ENGAGEMENT_BAIT" ||
      result.signals.is_engagement_bait >= 0.55) &&
    result.signals.is_job_prob < 0.75
  ) {
    return true;
  }

  const isNoiseCategory = PROFESSIONAL_HIDDEN_CATEGORIES.has(result.category);
  const jobRescueThreshold = isNoiseCategory ? 0.6 : 0.35;

  if (
    result.signals.is_job_prob >= jobRescueThreshold ||
    result.signals.is_recruiter_prob >= jobRescueThreshold ||
    result.signals.has_active_job_search >= jobRescueThreshold
  ) {
    return false;
  }

  if (settings.mode === "strict") {
    return !STRICT_ALLOWED_CATEGORIES.has(result.category);
  }

  const noiseProb = getNoiseProbabilitySum(result);
  return isNoiseCategory && noiseProb >= 0.55;
}

/**
 * Pure filtering rules engine.
 * Fails open (shows the post) when the filter is disabled or confidence is genuinely ambiguous.
 */
export function evaluateFilterDecision(
  result: ClassificationResult,
  settings: ExtensionSettings,
): FilterDecision {
  const opportunity = isJobOpportunity(result);
  const badgeText = buildBadgeText(result);

  if (!settings.enabled) {
    return {
      show: true,
      reason: "Filtro desactivado",
      badgeText,
      isJobOpportunity: opportunity,
    };
  }

  // Safety failsafe: keep post visible when confidence is low AND it isn't clearly split across noise categories
  if (
    result.confidence < settings.minConfidence &&
    !isClearlyNonJobNoise(result, settings)
  ) {
    return {
      show: true,
      reason: `Conservada por baja confianza (${Math.round(result.confidence * 100)}%)`,
      badgeText: `${badgeText} · Revisión`,
      isJobOpportunity: opportunity,
    };
  }

  if (settings.mode === "strict") {
    const allowed =
      STRICT_ALLOWED_CATEGORIES.has(result.category) || opportunity;
    return {
      show: allowed,
      reason: result.reason,
      badgeText: allowed ? badgeText : undefined,
      isJobOpportunity: opportunity,
    };
  }

  if (settings.mode === "professional") {
    if (STRICT_ALLOWED_CATEGORIES.has(result.category) || opportunity) {
      return {
        show: true,
        reason: result.reason,
        badgeText,
        isJobOpportunity: opportunity,
      };
    }

    if (result.is_engagement_bait && result.signals.is_engagement_bait >= 0.7) {
      return {
        show: false,
        reason: result.reason,
        isJobOpportunity: false,
      };
    }

    if (PROFESSIONAL_ALLOWED_CATEGORIES.has(result.category)) {
      const hasValue = result.professional_value !== "none";
      return {
        show: hasValue,
        reason: result.reason,
        badgeText: hasValue ? badgeText : undefined,
        isJobOpportunity: false,
      };
    }

    if (PROFESSIONAL_HIDDEN_CATEGORIES.has(result.category)) {
      return {
        show: false,
        reason: result.reason,
        isJobOpportunity: false,
      };
    }

    return {
      show: false,
      reason: result.reason,
      isJobOpportunity: false,
    };
  }

  // Custom mode: obey per-category toggle map
  const allowedInCustom = Boolean(settings.customCategories[result.category]);
  return {
    show: allowedInCustom,
    reason: result.reason,
    badgeText: allowedInCustom ? badgeText : undefined,
    isJobOpportunity: opportunity,
  };
}
