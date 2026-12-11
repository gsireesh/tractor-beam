/**
 * Run settings for the annotation pipeline, per provider.
 *
 * Single source of truth for values that used to be scattered as literals:
 * runner `run()` defaults (max tokens, timeout), the offscreen pipeline
 * (concurrency, minimum block length) and the circuit breaker (threshold).
 * The extraction-payload export reads the same table, so what a payload says
 * TractorBeam does and what the pipeline actually does can't drift apart.
 *
 * Type-only import of ModelProvider: model-config imports the runners, and the
 * runners import this file, so a value import here would form a cycle.
 */
import type { ModelProvider } from './model-config';

export interface RunSettings {
  /** Output-token cap per block request. */
  maxTokens: number;
  /** Per-request timeout. */
  timeoutMs: number;
  /** Block requests in flight at once. WebLLM runs one at a time on the local GPU. */
  concurrency: number;
  /** Consecutive failed blocks (reset by any success) that stop the run. */
  failureThreshold: number;
  /** An auth failure on the first block stops the run immediately. */
  failFastOnAuth: boolean;
  /** Blocks with less text than this are skipped. */
  minBlockChars: number;
}

/** Consecutive per-block failures that trip the circuit breaker. */
export const FAILURE_THRESHOLD = 3;

/** Blocks shorter than this many characters are not sent to the model. */
export const MIN_BLOCK_CHARS = 50;

const REMOTE_DEFAULTS = {
  maxTokens: 2048,
  timeoutMs: 60_000,
  failureThreshold: FAILURE_THRESHOLD,
  failFastOnAuth: true,
  minBlockChars: MIN_BLOCK_CHARS,
} as const;

export const RUN_SETTINGS: Record<ModelProvider, RunSettings> = {
  anthropic: { ...REMOTE_DEFAULTS, concurrency: 5 },
  openai: { ...REMOTE_DEFAULTS, concurrency: 3 },
  webllm: { ...REMOTE_DEFAULTS, maxTokens: 1024, concurrency: 1 },
};

/**
 * Settings that don't depend on a provider, for an export that leaves the model
 * out. Concurrency is omitted because it only means something for a provider.
 */
export const PROVIDERLESS_RUN_SETTINGS: Omit<RunSettings, 'concurrency'> = REMOTE_DEFAULTS;
