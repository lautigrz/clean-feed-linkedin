import { z } from "zod";

export const POST_CATEGORIES = [
  "JOB_OFFER",
  "RECRUITER_SEARCH",
  "FREELANCE",
  "REMOTE_JOB",
  "CAREER_ADVICE",
  "TECHNICAL_CONTENT",
  "ENGAGEMENT_BAIT",
  "MOTIVATIONAL",
  "SELF_PROMOTION",
  "AI_GENERATED_SPAM",
  "OTHER",
] as const;

export type PostCategory = (typeof POST_CATEGORIES)[number];

export const WORK_MODALITIES = [
  "REMOTE",
  "HYBRID",
  "ONSITE",
  "UNSPECIFIED",
] as const;

export type WorkModality = (typeof WORK_MODALITIES)[number];

export const PROFESSIONAL_VALUE_LEVELS = [
  "none",
  "low",
  "medium",
  "high",
] as const;

export type ProfessionalValueLevel = (typeof PROFESSIONAL_VALUE_LEVELS)[number];

export const PostCategorySchema = z.enum(POST_CATEGORIES);
export const WorkModalitySchema = z.enum(WORK_MODALITIES);
export const ProfessionalValueSchema = z.enum(PROFESSIONAL_VALUE_LEVELS);

export const ClassificationSignalsSchema = z.object({
  has_active_job_search: z.number().min(0).max(1),
  is_recruiter_prob: z.number().min(0).max(1),
  is_job_prob: z.number().min(0).max(1),
  has_location: z.number().min(0).max(1),
  has_skills: z.number().min(0).max(1),
  is_engagement_bait: z.number().min(0).max(1),
  professional_value_score: z.number().min(0).max(3),
  category_probabilities: z.record(PostCategorySchema, z.number().min(0).max(1)),
});

export type ClassificationSignals = z.infer<typeof ClassificationSignalsSchema>;

export const UsageMetricsSchema = z.object({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  estimated_cost_usd: z.number().nonnegative(),
  latency_ms: z.number().nonnegative(),
});

export type UsageMetrics = z.infer<typeof UsageMetricsSchema>;

export const ClassificationResultSchema = z.object({
  category: PostCategorySchema,
  is_job: z.boolean(),
  is_recruiter: z.boolean(),
  is_remote: z.boolean(),
  work_modality: WorkModalitySchema,
  has_location: z.boolean(),
  has_skills: z.boolean(),
  is_engagement_bait: z.boolean(),
  professional_value: ProfessionalValueSchema,
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1),
  signals: ClassificationSignalsSchema,
  model: z.string(),
  classified_at: z.string(),
  usage: UsageMetricsSchema.optional(),
});

export type ClassificationResult = z.infer<typeof ClassificationResultSchema>;

export const PostClassificationInputSchema = z
  .object({
    id: z.string().min(1).max(128),
    text: z.string().min(10).max(6000),
    authorHeadline: z.string().max(240).optional(),
    isRepost: z.boolean().optional(),
  })
  .strict();

export type PostClassificationInput = z.infer<
  typeof PostClassificationInputSchema
>;

export const ClassifyBatchRequestSchema = z
  .object({
    posts: z.array(PostClassificationInputSchema).min(1).max(15),
  })
  .strict();

export type ClassifyBatchRequest = z.infer<typeof ClassifyBatchRequestSchema>;

export interface ClassifyBatchResponseItem {
  id: string;
  result?: ClassificationResult;
  error?: string;
}

export interface ClassifyBatchResponse {
  results: ClassifyBatchResponseItem[];
  model: string;
}
