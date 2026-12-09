import type {
  BackendHealthStatus,
  ClassificationResult,
  ExtractedPost,
} from "./classification";
import type { ExtensionSettings, FeedStats, HiddenPostRecord } from "./settings";

export type ExtensionMessage =
  | { type: "CLASSIFY_POSTS"; posts: ExtractedPost[] }
  | { type: "GET_SETTINGS" }
  | { type: "UPDATE_SETTINGS"; settings: Partial<ExtensionSettings> }
  | { type: "GET_STATS" }
  | { type: "RESET_STATS" }
  | { type: "GET_HEALTH" }
  | { type: "GET_HIDDEN_POSTS" }
  | { type: "RECORD_HIDDEN_POST"; record: HiddenPostRecord }
  | { type: "RESTORE_POST"; hash: string }
  | { type: "CLEAR_CACHE" }
  | { type: "SETTINGS_CHANGED"; settings: ExtensionSettings }
  | { type: "RESTORE_POST_IN_TAB"; hash: string };

export interface ClassifyPostsResponse {
  ok: boolean;
  results: Record<string, ClassificationResult>;
  errors?: Record<string, string>;
}

export interface SettingsResponse {
  ok: boolean;
  settings: ExtensionSettings;
}

export interface StatsResponse {
  ok: boolean;
  stats: FeedStats;
}

export interface HealthResponse {
  ok: boolean;
  health: BackendHealthStatus;
}

export interface HiddenPostsResponse {
  ok: boolean;
  posts: HiddenPostRecord[];
}
