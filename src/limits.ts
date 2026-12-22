/**
 * Pure numeric/string limits shared by the Host config schema and the browser
 * settings page. No Node or schemastery imports, so the client bundle can
 * inline this module.
 *
 * @module dsh-coralbricks-provider/limits
 */

/** Default credential reference (environment variable name). */
export const DEFAULT_API_KEY_ENV = 'CORAL_API_KEY'

/** Default CoralBricks OpenAI-compatible base URL. */
export const DEFAULT_API_BASE = 'https://inference.coralbricks.ai/v1'

/** Default budget for the generate response's first byte. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 300_000

/** Default budget a stream may stall before the connection is treated as dead. */
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000

/** Upper bound accepted for a configured output-token cap. */
export const MAX_OUTPUT_TOKEN_LIMIT = 1_048_576

/** `0` means "omit max_tokens from the request body". */
export const OMIT_OUTPUT_TOKENS = 0

/** Bounds for a custom context window (whole tokens). */
export const CONTEXT_WINDOW_MIN = 1
export const CONTEXT_WINDOW_MAX = 10_000_000

/**
 * Billing mode of the configured CoralBricks key.
 *
 * - `api`: pay-as-you-go key, prepaid credit balance, per-token billing,
 *   concurrency limited by the account (no client-side cap by default).
 * - `subscription`: flat-rate subscription key (unlimited tokens, one request
 *   at a time by default, optional second lane), no prepaid balance.
 */
export type CoralMode = 'api' | 'subscription'

/** Default billing mode. */
export const DEFAULT_MODE: CoralMode = 'api'

/** Default client-side concurrency for a subscription key (one request at a time). */
export const SUBSCRIPTION_DEFAULT_CONCURRENCY = 1

/** Bounds for the optional client-side concurrency cap. */
export const MAX_CONCURRENCY_LIMIT = 64

/** Whether a value is a valid billing mode. */
export function isCoralMode(value: unknown): value is CoralMode {
  return value === 'api' || value === 'subscription'
}

/** Whether a value is a valid concurrency cap. */
export function isValidConcurrency(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= 1 && value <= MAX_CONCURRENCY_LIMIT
}

/** Whether a value is a valid context window override. */
export function isValidContextWindow(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= CONTEXT_WINDOW_MIN && value <= CONTEXT_WINDOW_MAX
}

/** Whether a value is a valid output-budget setting. */
export function isValidMaxOutputTokens(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    && value >= OMIT_OUTPUT_TOKENS && value <= MAX_OUTPUT_TOKEN_LIMIT
}

/**
 * Parse a human token count: whole digits, or a `K`/`M` shorthand
 * (`32K` = 32,000, `1M` = 1,000,000). Returns undefined when unparseable.
 */
export function parseTokenCount(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const match = /^(\d+)(?:\.(\d+))?\s*([kKmM])?$/.exec(trimmed)
  if (match === null) return undefined
  const whole = Number(match[1])
  const fraction = match[2] === undefined ? 0 : Number(`0.${match[2]}`)
  const suffix = match[3]?.toLowerCase()
  const multiplier = suffix === 'k' ? 1_000 : suffix === 'm' ? 1_000_000 : 1
  const value = Math.round((whole + fraction) * multiplier)
  return Number.isSafeInteger(value) ? value : undefined
}
