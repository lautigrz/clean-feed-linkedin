import type { PostCategory } from "./classification";

export type FilterMode = "strict" | "professional" | "custom";

export interface ExtensionSettings {
  enabled: boolean;
  mode: FilterMode;
  customCategories: Record<PostCategory, boolean>;
  minConfidence: number;
  maxRequestsPerMinute: number;
  backendUrl: string;
  showReasonBadges: boolean;
}

export interface FeedStats {
  analyzed: number;
  hidden: number;
  jobsFound: number;
  cacheHits: number;
  apiCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  estimatedCostUsd: number;
  totalLatencyMs: number;
  todayDate: string;
  todayInputTokens: number;
  todayCostUsd: number;
  todayApiCalls: number;
  lastUpdatedAt: string;
}

export interface HiddenPostRecord {
  hash: string;
  snippet: string;
  authorName?: string;
  category: PostCategory;
  reason: string;
  confidence: number;
  hiddenAt: string;
  restored: boolean;
}

export const DEFAULT_CUSTOM_CATEGORIES: Record<PostCategory, boolean> = {
  JOB_OFFER: true,
  RECRUITER_SEARCH: true,
  FREELANCE: true,
  REMOTE_JOB: true,
  CAREER_ADVICE: true,
  TECHNICAL_CONTENT: true,
  ENGAGEMENT_BAIT: false,
  MOTIVATIONAL: false,
  SELF_PROMOTION: false,
  AI_GENERATED_SPAM: false,
  OTHER: false,
};

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  mode: "professional",
  customCategories: { ...DEFAULT_CUSTOM_CATEGORIES },
  minConfidence: 0.45,
  maxRequestsPerMinute: 60,
  backendUrl: "http://localhost:3001",
  showReasonBadges: true,
};

export const DEFAULT_STATS: FeedStats = {
  analyzed: 0,
  hidden: 0,
  jobsFound: 0,
  cacheHits: 0,
  apiCalls: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  estimatedCostUsd: 0,
  totalLatencyMs: 0,
  todayDate: "",
  todayInputTokens: 0,
  todayCostUsd: 0,
  todayApiCalls: 0,
  lastUpdatedAt: new Date(0).toISOString(),
};
