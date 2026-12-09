import { describe, expect, it } from "vitest";
import { LINKEDIN_POST_DATASET } from "../src/dataset/linkedin-posts-sample.js";
import { ClassificationBatchProcessor } from "../src/services/batch-processor.js";
import { JevClassifierAdapter } from "../src/services/jev.js";
import { POST_CATEGORIES } from "../src/types/classification.js";

function createMockSystemOneFetch(payload: unknown, status = 200) {
  return async (input: string) => {
    if (input.endsWith("/v1/models")) {
      return new Response(
        JSON.stringify({
          models: [
            {
              name: "jev-1.14.0",
              description: "Jev System One",
              release_date: "2026-10-14",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

describe("JevClassifierAdapter (@typesafe-ai/sdk integration)", () => {
  it("maps real TypeSafe System One responses into validated ClassificationResult", async () => {
    const categoryProbs = Object.fromEntries(
      POST_CATEGORIES.map((c) => [c, c === "RECRUITER_SEARCH" ? 0.91 : 0.009]),
    );

    const adapter = new JevClassifierAdapter({
      apiKey: "test-key",
      model: "jev-1.14.0",
      fetch: createMockSystemOneFetch({
        model: "jev-1.14.0",
        usage: { input_tokens: 180, output_tokens: 0 },
        answers: {
          category: {
            type: "choice",
            choice: "RECRUITER_SEARCH",
            confidence: 0.93,
            probabilities: categoryProbs,
          },
          has_active_job_search: { type: "noul", noul: 0.94 },
          is_recruiter: { type: "noul", noul: 0.96 },
          is_job: { type: "noul", noul: 0.89 },
          work_modality: {
            type: "choice",
            choice: "REMOTE",
            confidence: 0.95,
            probabilities: {
              REMOTE: 0.95,
              HYBRID: 0.02,
              ONSITE: 0.01,
              UNSPECIFIED: 0.02,
            },
          },
          has_location: { type: "noul", noul: 0.72 },
          has_skills: { type: "noul", noul: 0.88 },
          is_engagement_bait: { type: "noul", noul: 0.04 },
          professional_value: {
            type: "score",
            score: 2.85,
            confidence: 0.91,
            legend: { "0": "none", "1": "low", "2": "medium", "3": "high" },
            probabilities: { "0": 0.01, "1": 0.02, "2": 0.12, "3": 0.85 },
          },
        },
      }),
    });

    const result = await adapter.classifyPost({
      id: "post-1",
      text: "Busco desarrollador Backend Node.js 100% remoto para cliente en USA. Mandame tu CV!",
      authorHeadline: "Senior IT Recruiter",
    });

    expect(result.category).toBe("RECRUITER_SEARCH");
    expect(result.is_recruiter).toBe(true);
    expect(result.is_job).toBe(true);
    expect(result.is_remote).toBe(true);
    expect(result.professional_value).toBe("high");
    expect(result.confidence).toBe(0.93);
    expect(result.reason).toContain("Recruiter buscando candidatos");
    expect(result.reason).toContain("modalidad remota");

    const health = await adapter.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.connected).toBe(true);
  });

  it("deduplicates identical posts in ClassificationBatchProcessor", async () => {
    let fetchCalls = 0;
    const categoryProbs = Object.fromEntries(
      POST_CATEGORIES.map((c) => [c, c === "JOB_OFFER" ? 0.9 : 0.01]),
    );

    const adapter = new JevClassifierAdapter({
      apiKey: "test-key",
      fetch: async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            model: "jev-latest",
            usage: { input_tokens: 120, output_tokens: 0 },
            answers: {
              category: {
                type: "choice",
                choice: "JOB_OFFER",
                confidence: 0.9,
                probabilities: categoryProbs,
              },
              has_active_job_search: { type: "noul", noul: 0.91 },
              is_recruiter: { type: "noul", noul: 0.2 },
              is_job: { type: "noul", noul: 0.95 },
              work_modality: {
                type: "choice",
                choice: "REMOTE",
                confidence: 0.9,
                probabilities: {
                  REMOTE: 0.9,
                  HYBRID: 0.05,
                  ONSITE: 0.02,
                  UNSPECIFIED: 0.03,
                },
              },
              has_location: { type: "noul", noul: 0.5 },
              has_skills: { type: "noul", noul: 0.9 },
              is_engagement_bait: { type: "noul", noul: 0.02 },
              professional_value: {
                type: "score",
                score: 2.8,
                confidence: 0.9,
                legend: { "0": "none", "1": "low", "2": "medium", "3": "high" },
                probabilities: { "0": 0.01, "1": 0.03, "2": 0.16, "3": 0.8 },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const processor = new ClassificationBatchProcessor(adapter, {
      concurrency: 2,
    });

    await processor.processOne({
      id: "a",
      text: "Hiring Senior Node.js Engineer remote USD salary",
    });
    await processor.processOne({
      id: "b",
      text: "  Hiring   Senior Node.js Engineer remote USD salary ",
    });

    expect(fetchCalls).toBe(1);
  });

  it("includes at least 100 labeled posts covering all 11 categories", () => {
    expect(LINKEDIN_POST_DATASET.length).toBeGreaterThanOrEqual(100);
    const categoriesPresent = new Set(
      LINKEDIN_POST_DATASET.map((sample) => sample.expectedCategory),
    );
    for (const category of POST_CATEGORIES) {
      expect(categoriesPresent.has(category)).toBe(true);
    }
  });
});
