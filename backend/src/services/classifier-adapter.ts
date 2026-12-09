import type {
  ClassificationResult,
  PostClassificationInput,
} from "../types/classification.js";

export interface AdapterHealthCheck {
  ok: boolean;
  configured: boolean;
  connected: boolean;
  model: string;
  latencyMs?: number;
  error?: string;
}

/**
 * Decoupled classifier interface so Jev can be swapped for any other model/provider in the future.
 */
export interface ClassifierAdapter {
  readonly providerName: string;
  readonly modelName: string;
  classifyPost(input: PostClassificationInput): Promise<ClassificationResult>;
  healthCheck(): Promise<AdapterHealthCheck>;
}
