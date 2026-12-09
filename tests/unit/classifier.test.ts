import { describe, expect, it } from "vitest";
import {
  buildBadgeText,
  evaluateFilterDecision,
  isJobOpportunity,
} from "../../src/services/classifier";
import {
  POST_CATEGORIES,
  type ClassificationResult,
  type PostCategory,
} from "../../src/types/classification";
import {
  DEFAULT_CUSTOM_CATEGORIES,
  DEFAULT_SETTINGS,
  type ExtensionSettings,
} from "../../src/types/settings";

function makeResult(
  overrides: Partial<ClassificationResult> = {},
): ClassificationResult {
  const category: PostCategory = overrides.category ?? "JOB_OFFER";
  const probabilities = Object.fromEntries(
    POST_CATEGORIES.map((cat) => [cat, cat === category ? 0.92 : 0.008]),
  ) as Record<PostCategory, number>;

  return {
    category,
    is_job: category === "JOB_OFFER" || category === "REMOTE_JOB" || category === "FREELANCE",
    is_recruiter: category === "RECRUITER_SEARCH",
    is_remote: category === "REMOTE_JOB",
    work_modality: category === "REMOTE_JOB" ? "REMOTE" : "UNSPECIFIED",
    has_location: true,
    has_skills: true,
    is_engagement_bait: category === "ENGAGEMENT_BAIT",
    professional_value: "high",
    confidence: 0.94,
    reason: "Clasificación de prueba",
    signals: {
      has_active_job_search: category === "JOB_OFFER" ? 0.95 : 0.1,
      is_recruiter_prob: category === "RECRUITER_SEARCH" ? 0.93 : 0.1,
      is_job_prob: category === "JOB_OFFER" ? 0.96 : 0.1,
      has_location: 0.8,
      has_skills: 0.85,
      is_engagement_bait: category === "ENGAGEMENT_BAIT" ? 0.92 : 0.05,
      professional_value_score: 2.7,
      category_probabilities: probabilities,
    },
    model: "jev-latest",
    classified_at: "2026-12-09T10:00:00.000Z",
    ...overrides,
  };
}

describe("evaluateFilterDecision", () => {
  it("keeps all job opportunity categories (including REMOTE_JOB) in strict mode", () => {
    const strictSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "strict",
    };

    for (const cat of [
      "JOB_OFFER",
      "RECRUITER_SEARCH",
      "FREELANCE",
      "REMOTE_JOB",
    ] as PostCategory[]) {
      const decision = evaluateFilterDecision(
        makeResult({ category: cat }),
        strictSettings,
      );
      expect(decision.show).toBe(true);
      expect(decision.isJobOpportunity).toBe(true);
    }

    const techDecision = evaluateFilterDecision(
      makeResult({ category: "TECHNICAL_CONTENT", is_job: false }),
      strictSettings,
    );
    expect(techDecision.show).toBe(false);

    // Even with low 11-way confidence (38%), non-job TECHNICAL_CONTENT must be hidden in strict mode
    const lowConfTech = evaluateFilterDecision(
      makeResult({
        category: "TECHNICAL_CONTENT",
        confidence: 0.38,
        is_job: false,
        signals: {
          ...makeResult().signals,
          is_job_prob: 0.05,
          is_recruiter_prob: 0.04,
          has_active_job_search: 0.05,
        },
      }),
      strictSettings,
    );
    expect(lowConfTech.show).toBe(false);
  });

  it("shows jobs, recruiters, freelance, and valuable technical/career posts in professional mode", () => {
    const proSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "professional",
    };

    expect(
      evaluateFilterDecision(
        makeResult({ category: "TECHNICAL_CONTENT", is_job: false }),
        proSettings,
      ).show,
    ).toBe(true);

    expect(
      evaluateFilterDecision(
        makeResult({ category: "CAREER_ADVICE", is_job: false }),
        proSettings,
      ).show,
    ).toBe(true);

    for (const hiddenCat of [
      "ENGAGEMENT_BAIT",
      "MOTIVATIONAL",
      "SELF_PROMOTION",
      "AI_GENERATED_SPAM",
      "OTHER",
    ] as PostCategory[]) {
      expect(
        evaluateFilterDecision(
          makeResult({ category: hiddenCat, is_job: false }),
          proSettings,
        ).show,
      ).toBe(false);
    }
  });

  it("hides career advice disguised as high-confidence engagement bait in professional mode", () => {
    const proSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "professional",
    };

    const disguised = makeResult({
      category: "CAREER_ADVICE",
      is_job: false,
      is_engagement_bait: true,
      signals: {
        ...makeResult().signals,
        is_job_prob: 0.05,
        is_engagement_bait: 0.88,
      },
    });

    expect(evaluateFilterDecision(disguised, proSettings).show).toBe(false);
  });

  it("respects custom per-category toggles", () => {
    const customSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      mode: "custom",
      customCategories: {
        ...DEFAULT_CUSTOM_CATEGORIES,
        MOTIVATIONAL: true,
        TECHNICAL_CONTENT: false,
      },
    };

    expect(
      evaluateFilterDecision(
        makeResult({ category: "MOTIVATIONAL", is_job: false }),
        customSettings,
      ).show,
    ).toBe(true);

    expect(
      evaluateFilterDecision(
        makeResult({ category: "TECHNICAL_CONTENT", is_job: false }),
        customSettings,
      ).show,
    ).toBe(false);
  });

  it("fails open when confidence is genuinely ambiguous or filter is disabled", () => {
    const lowConfAmbiguous = makeResult({
      category: "CAREER_ADVICE",
      confidence: 0.3,
      is_job: false,
      signals: {
        ...makeResult().signals,
        is_job_prob: 0.42,
        is_engagement_bait: 0.15,
        category_probabilities: {
          ...makeResult().signals.category_probabilities,
          CAREER_ADVICE: 0.3,
          JOB_OFFER: 0.28,
          TECHNICAL_CONTENT: 0.22,
          SELF_PROMOTION: 0.1,
          MOTIVATIONAL: 0.05,
          AI_GENERATED_SPAM: 0.03,
          OTHER: 0.02,
        },
      },
    });
    expect(evaluateFilterDecision(lowConfAmbiguous, DEFAULT_SETTINGS).show).toBe(
      true,
    );

    // Job-themed engagement bait ("comment CV for job list") with moderate job signal must still be hidden
    const jobThemedBait = makeResult({
      category: "ENGAGEMENT_BAIT",
      confidence: 0.39,
      is_job: false,
      is_engagement_bait: true,
      signals: {
        ...makeResult().signals,
        is_job_prob: 0.45,
        has_active_job_search: 0.48,
        is_engagement_bait: 0.62,
      },
    });
    expect(
      evaluateFilterDecision(jobThemedBait, {
        ...DEFAULT_SETTINGS,
        mode: "strict",
      }).show,
    ).toBe(false);

    // When probability is split between two noise categories (e.g. SELF_PROMOTION + ENGAGEMENT_BAIT),
    // it should still be hidden in professional mode instead of leaking through as "Revisión".
    const splitNoise = makeResult({
      category: "SELF_PROMOTION",
      confidence: 0.36,
      is_job: false,
      signals: {
        ...makeResult().signals,
        is_job_prob: 0.04,
        is_recruiter_prob: 0.03,
        has_active_job_search: 0.05,
        is_engagement_bait: 0.45,
        category_probabilities: {
          ...makeResult().signals.category_probabilities,
          SELF_PROMOTION: 0.38,
          ENGAGEMENT_BAIT: 0.34,
          AI_GENERATED_SPAM: 0.14,
          MOTIVATIONAL: 0.08,
          OTHER: 0.04,
          JOB_OFFER: 0.01,
          TECHNICAL_CONTENT: 0.01,
        },
      },
    });
    expect(evaluateFilterDecision(splitNoise, DEFAULT_SETTINGS).show).toBe(false);

    const disabledSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      enabled: false,
    };
    expect(
      evaluateFilterDecision(
        makeResult({ category: "ENGAGEMENT_BAIT", is_job: false }),
        disabledSettings,
      ).show,
    ).toBe(true);
  });

  it("builds descriptive badge text and detects job opportunities", () => {
    const res = makeResult({
      category: "JOB_OFFER",
      is_remote: true,
    });
    expect(isJobOpportunity(res)).toBe(true);
    expect(buildBadgeText(res)).toBe("Oferta laboral · Remoto");
  });
});
