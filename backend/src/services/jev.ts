import {
  APIError,
  AuthenticationError,
  TypeSafeClient,
  choice,
  noul,
  score,
  type Fetch,
} from "@typesafe-ai/sdk";
import {
  ClassificationResultSchema,
  POST_CATEGORIES,
  type ClassificationResult,
  type PostCategory,
  type PostClassificationInput,
  type ProfessionalValueLevel,
  type WorkModality,
} from "../types/classification.js";
import type {
  AdapterHealthCheck,
  ClassifierAdapter,
} from "./classifier-adapter.js";

export interface JevAdapterConfig {
  apiKey?: string;
  baseURL?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  pricePer1MInputTokens?: number;
  fetch?: Fetch;
}

const CATEGORY_CRITERIA: Record<PostCategory, string> = {
  JOB_OFFER:
    "Concrete job opening or hiring announcement for a specific role, position, or vacancy with application details or role scope.",
  RECRUITER_SEARCH:
    "A recruiter, talent acquisition specialist, or hiring manager actively looking for candidates or asking for profiles/CVs.",
  FREELANCE:
    "Freelance project, contractor opportunity, consulting gig, or short-term paid collaboration seeking specialists.",
  REMOTE_JOB:
    "Explicitly remote or work-from-anywhere job opportunity, vacancy, or hiring call.",
  CAREER_ADVICE:
    "Substantive career guidance, interview preparation, salary negotiation, or actionable professional growth advice without clickbait.",
  TECHNICAL_CONTENT:
    "Educational or technical post about software engineering, architecture, programming, data, DevOps, AI engineering, benchmarks, or concrete technical learnings.",
  ENGAGEMENT_BAIT:
    "Post designed mainly to farm likes, comments, or reach (e.g. 'comment YES to get my PDF', 'agree?', ragebait, fake polls, viral hooks).",
  MOTIVATIONAL:
    "Generic inspirational quotes, hustle-culture clichés, dramatic personal anecdotes with shallow life lessons, or generic positivity.",
  SELF_PROMOTION:
    "Boasting, humble-bragging, generic product/course/agency pitches, or self-congratulatory announcements without real educational value.",
  AI_GENERATED_SPAM:
    "Generic, repetitive, formulaic AI-written fluff filled with buzzwords, listicles, and emojis offering no original insight.",
  OTHER:
    "General news, personal life updates, company events, memes, or content that does not fit any of the categories above.",
};

const WORK_MODALITY_CRITERIA: Record<WorkModality, string> = {
  REMOTE: "Explicitly remote, 100% remote, WFH, or work from anywhere.",
  HYBRID: "Explicitly hybrid (mix of remote and in-office days).",
  ONSITE: "Explicitly on-site, in-person, or in-office only.",
  UNSPECIFIED: "Does not specify a work modality.",
};

const PROFESSIONAL_VALUE_RUBRIC = [
  "No professional value: spam, engagement bait, or empty fluff.",
  "Low professional value: generic motivation, self-promotion, or surface-level commentary.",
  "Medium professional value: useful career perspective, industry news, or practical tips.",
  "High professional value: concrete job opportunity, active recruiter search, or deep technical/educational insight.",
] as const;

const CATEGORY_SPANISH_LABELS: Record<PostCategory, string> = {
  JOB_OFFER: "Oferta laboral concreta",
  RECRUITER_SEARCH: "Recruiter buscando candidatos",
  FREELANCE: "Oportunidad freelance o contractor",
  REMOTE_JOB: "Oportunidad laboral remota",
  CAREER_ADVICE: "Consejo profesional de valor",
  TECHNICAL_CONTENT: "Contenido técnico o educativo",
  ENGAGEMENT_BAIT: "Publicación tipo engagement bait",
  MOTIVATIONAL: "Contenido motivacional genérico",
  SELF_PROMOTION: "Autobombo o promoción personal",
  AI_GENERATED_SPAM: "Contenido genérico tipo spam de IA",
  OTHER: "Contenido general sin foco laboral",
};

function mapScoreToLevel(value: number): ProfessionalValueLevel {
  if (value < 0.75) return "none";
  if (value < 1.5) return "low";
  if (value < 2.35) return "medium";
  return "high";
}

function synthesizeReason(params: {
  category: PostCategory;
  isJob: boolean;
  isRecruiter: boolean;
  isRemote: boolean;
  workModality: WorkModality;
  hasSkills: boolean;
  hasLocation: boolean;
  isEngagementBait: boolean;
  professionalValue: ProfessionalValueLevel;
}): string {
  const details: string[] = [CATEGORY_SPANISH_LABELS[params.category]];

  if (params.isRecruiter && params.category !== "RECRUITER_SEARCH") {
    details.push("publicada por recruiter");
  }
  if (params.isJob && params.category === "RECRUITER_SEARCH") {
    details.push("con vacante activa");
  }
  if (params.isRemote && params.category !== "REMOTE_JOB") {
    details.push("modalidad remota");
  } else if (params.workModality === "HYBRID") {
    details.push("modalidad híbrida");
  } else if (params.workModality === "ONSITE") {
    details.push("modalidad presencial");
  }
  if (params.hasSkills && (params.isJob || params.category === "TECHNICAL_CONTENT")) {
    details.push("especifica tecnologías/habilidades");
  }
  if (params.hasLocation && params.isJob) {
    details.push("incluye ubicación");
  }
  if (params.isEngagementBait && params.category !== "ENGAGEMENT_BAIT") {
    details.push("señales de engagement bait");
  }

  return details.join(" · ");
}

export class JevClassifierAdapter implements ClassifierAdapter {
  public readonly providerName = "typesafe-jev";
  public readonly modelName: string;
  private readonly apiKey?: string;
  private readonly pricePer1MInputTokens: number;
  private readonly client: TypeSafeClient | null;

  constructor(config: JevAdapterConfig = {}) {
    this.apiKey = (config.apiKey ?? process.env.TYPESAFE_API_KEY)?.trim();
    this.modelName =
      (config.model ?? process.env.TYPESAFE_MODEL ?? "jev-latest").trim() ||
      "jev-latest";
    const envPrice = Number(process.env.JEV_PRICE_PER_1M_INPUT_TOKENS ?? 0.042);
    this.pricePer1MInputTokens =
      config.pricePer1MInputTokens ??
      (Number.isFinite(envPrice) && envPrice >= 0 ? envPrice : 0.042);

    if (this.apiKey) {
      this.client = new TypeSafeClient({
        apiKey: this.apiKey,
        baseURL: config.baseURL ?? process.env.TYPESAFE_BASE_URL,
        defaultModel: this.modelName,
        timeout: config.timeoutMs ?? 15_000,
        retry: {
          maxRetries: config.maxRetries ?? 3,
          backoffInitialMs: 500,
          backoffMaxMs: 6000,
          backoffJitter: 0.25,
          respectRetryAfter: true,
        },
        logLevel: "warn",
        fetch: config.fetch,
      });
    } else {
      this.client = null;
    }
  }

  async classifyPost(
    input: PostClassificationInput,
  ): Promise<ClassificationResult> {
    if (!this.client) {
      throw new Error(
        "TYPESAFE_API_KEY no está configurada en el backend. Revisá backend/.env.",
      );
    }

    const state: Record<string, string | boolean> = {
      post_text: input.text,
    };
    if (input.authorHeadline) {
      state.author_headline = input.authorHeadline;
    }
    if (input.isRepost !== undefined) {
      state.is_repost = input.isRepost;
    }

    const startedAt = Date.now();
    const response = await this.client.systemOne({
      model: this.modelName,
      state,
      questions: {
        category: choice(
          "Classify this LinkedIn post into the single most accurate primary category.",
          CATEGORY_CRITERIA,
        ),
        has_active_job_search: noul(
          "Does this LinkedIn post announce an active job search, open role, or hiring process seeking candidates?",
        ),
        is_recruiter: noul(
          "Is the author acting as a recruiter, talent acquisition specialist, HR, or hiring manager searching for candidates?",
        ),
        is_job: noul(
          "Does this post contain a concrete job opportunity, vacancy, freelance project, or contract role?",
        ),
        work_modality: choice(
          "What work modality is specified in this post, if any?",
          WORK_MODALITY_CRITERIA,
        ),
        has_location: noul(
          "Does this post specify geographic location, city, country, or timezone information for a role?",
        ),
        has_skills: noul(
          "Does this post list specific technologies, programming languages, frameworks, or required professional skills?",
        ),
        is_engagement_bait: noul(
          "Does this post use engagement bait tactics (such as asking users to comment a keyword, ragebait, or artificial virality hooks)?",
        ),
        professional_value: score(
          "Rate the genuine professional value of this LinkedIn post for a job seeker or tech professional.",
          PROFESSIONAL_VALUE_RUBRIC,
        ),
      },
    });

    const { answers } = response;
    const category = answers.category.choice;
    const workModality = answers.work_modality.choice;
    const isJob =
      answers.is_job.noul >= 0.5 ||
      category === "JOB_OFFER" ||
      category === "REMOTE_JOB" ||
      category === "FREELANCE";
    const isRecruiter =
      answers.is_recruiter.noul >= 0.5 || category === "RECRUITER_SEARCH";
    const isRemote = workModality === "REMOTE" || category === "REMOTE_JOB";
    const hasLocation = answers.has_location.noul >= 0.5;
    const hasSkills = answers.has_skills.noul >= 0.5;
    const isEngagementBait =
      answers.is_engagement_bait.noul >= 0.5 || category === "ENGAGEMENT_BAIT";
    const professionalValue = mapScoreToLevel(answers.professional_value.score);

    const categoryProbabilities = {} as Record<PostCategory, number>;
    for (const cat of POST_CATEGORIES) {
      categoryProbabilities[cat] = Number(
        (answers.category.probabilities[cat] ?? 0).toFixed(4),
      );
    }

    const reason = synthesizeReason({
      category,
      isJob,
      isRecruiter,
      isRemote,
      workModality,
      hasSkills,
      hasLocation,
      isEngagementBait,
      professionalValue,
    });

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const inputTokens = Math.max(0, response.usage?.input_tokens ?? 0);
    const outputTokens = Math.max(0, response.usage?.output_tokens ?? 0);
    const estimatedCostUsd = Number(
      ((inputTokens / 1_000_000) * this.pricePer1MInputTokens).toFixed(8),
    );

    const candidate: ClassificationResult = {
      category,
      is_job: isJob,
      is_recruiter: isRecruiter,
      is_remote: isRemote,
      work_modality: workModality,
      has_location: hasLocation,
      has_skills: hasSkills,
      is_engagement_bait: isEngagementBait,
      professional_value: professionalValue,
      confidence: Number(answers.category.confidence.toFixed(4)),
      reason,
      signals: {
        has_active_job_search: Number(
          answers.has_active_job_search.noul.toFixed(4),
        ),
        is_recruiter_prob: Number(answers.is_recruiter.noul.toFixed(4)),
        is_job_prob: Number(answers.is_job.noul.toFixed(4)),
        has_location: Number(answers.has_location.noul.toFixed(4)),
        has_skills: Number(answers.has_skills.noul.toFixed(4)),
        is_engagement_bait: Number(answers.is_engagement_bait.noul.toFixed(4)),
        professional_value_score: Number(
          answers.professional_value.score.toFixed(4),
        ),
        category_probabilities: categoryProbabilities,
      },
      model: response.model || this.modelName,
      classified_at: new Date().toISOString(),
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        estimated_cost_usd: estimatedCostUsd,
        latency_ms: latencyMs,
      },
    };

    return ClassificationResultSchema.parse(candidate);
  }

  async healthCheck(): Promise<AdapterHealthCheck> {
    if (!this.client) {
      return {
        ok: false,
        configured: false,
        connected: false,
        model: this.modelName,
        error: "TYPESAFE_API_KEY no configurada",
      };
    }

    const startedAt = Date.now();
    try {
      await this.client.models.list({ timeout: 5000, retry: { maxRetries: 0 } });
      return {
        ok: true,
        configured: true,
        connected: true,
        model: this.modelName,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      let message = "Error de conexión con TypeSafe Jev";
      if (error instanceof AuthenticationError) {
        message = "API key de TypeSafe inválida o sin permisos (401)";
      } else if (error instanceof APIError) {
        message = `TypeSafe API respondió HTTP ${error.status}`;
      } else if (error instanceof Error) {
        message = error.message;
      }

      return {
        ok: false,
        configured: true,
        connected: false,
        model: this.modelName,
        latencyMs: Date.now() - startedAt,
        error: message,
      };
    }
  }
}
