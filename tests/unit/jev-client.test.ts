import { describe, expect, it, vi } from "vitest";
import { JevBackendClient } from "../../src/services/jev-client";
import { POST_CATEGORIES, type PostCategory } from "../../src/types/classification";

function validClassification(category: PostCategory = "JOB_OFFER") {
  return {
    category,
    is_job: true,
    is_recruiter: false,
    is_remote: true,
    work_modality: "REMOTE",
    has_location: false,
    has_skills: true,
    is_engagement_bait: false,
    professional_value: "high",
    confidence: 0.95,
    reason: "Oferta laboral remota",
    signals: {
      has_active_job_search: 0.92,
      is_recruiter_prob: 0.25,
      is_job_prob: 0.96,
      has_location: 0.2,
      has_skills: 0.9,
      is_engagement_bait: 0.03,
      professional_value_score: 2.8,
      category_probabilities: Object.fromEntries(
        POST_CATEGORIES.map((c) => [c, c === category ? 0.95 : 0.005]),
      ),
    },
    model: "jev-latest",
    classified_at: "2026-12-09T10:00:00.000Z",
  };
}

describe("JevBackendClient", () => {
  it("retries with backoff on HTTP 429 and succeeds on next attempt", async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(
        JSON.stringify({
          model: "jev-latest",
          results: [{ id: "p1", result: validClassification() }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const client = new JevBackendClient({
      baseUrl: "http://localhost:3001",
      maxRetries: 2,
      baseBackoffMs: 10,
      fetchImpl: mockFetch,
    });

    const out = await client.classifyBatch([
      { id: "p1", text: "Hiring Senior TypeScript developer remote" },
    ]);

    expect(calls).toBe(2);
    expect(out.results.p1?.category).toBe("JOB_OFFER");
    expect(Object.keys(out.errors)).toHaveLength(0);
  });

  it("reports offline health cleanly when backend is unreachable", async () => {
    const failingFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;

    const client = new JevBackendClient({
      baseUrl: "http://localhost:3001",
      fetchImpl: failingFetch,
    });

    const health = await client.checkHealth();
    expect(health.ok).toBe(false);
    expect(health.backendReachable).toBe(false);
    expect(health.jevConnected).toBe(false);
  });
});
