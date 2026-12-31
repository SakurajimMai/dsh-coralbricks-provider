/**
 * Plugin configuration for `llm-coralbricks`.
 *
 * Every field is optional: a missing API key resolves through
 * {@link Config.apiKeyEnv} at each request (the web settings page writes it
 * through the credentials seam), and `apiBase` defaults to CoralBricks'
 * public OpenAI-compatible gateway.
 *
 * @module dsh-coralbricks-provider/config
 */

import { join } from 'node:path'
import { homedir } from 'node:os'
import z from '@deepseek-ai/schemastery'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { markVolatileFields } from './config-volatile.ts'

import {
  DEFAULT_API_KEY_ENV,
  DEFAULT_API_BASE,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  MAX_OUTPUT_TOKEN_LIMIT,
  OMIT_OUTPUT_TOKENS,
  CONTEXT_WINDOW_MIN,
  CONTEXT_WINDOW_MAX,
  isValidContextWindow,
  isValidMaxOutputTokens,
  isCoralMode,
  isValidConcurrency,
  DEFAULT_MODE,
  MAX_CONCURRENCY_LIMIT,
  type CoralMode,
} from './limits.ts'
import type { AccountConfig } from './accounts.ts'

export {
  DEFAULT_API_KEY_ENV,
  DEFAULT_API_BASE,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  MAX_OUTPUT_TOKEN_LIMIT,
  OMIT_OUTPUT_TOKENS,
  CONTEXT_WINDOW_MIN,
  CONTEXT_WINDOW_MAX,
  DEFAULT_MODE,
  MAX_CONCURRENCY_LIMIT,
  SUBSCRIPTION_DEFAULT_CONCURRENCY,
} from './limits.ts'
export type { CoralMode } from './limits.ts'

/** Default model catalog cache path. */
export const DEFAULT_MODELS_CACHE_PATH = join(homedir(), '.coralbricks', 'models-cache.json')

/** Plugin config, validated by the same-named schemastery schema. */
export interface Config {
  /** Credential reference (environment-variable name) resolved per request; defaults to `CORAL_API_KEY`. */
  apiKeyEnv?: string
  /** Literal API key override (composition config only); takes precedence over `apiKeyEnv`. */
  apiKey?: string
  /** API base; defaults to the public CoralBricks inference gateway. */
  apiBase?: string
  /** Model catalog cache path; defaults to `~/.coralbricks/models-cache.json`. */
  modelsCachePath?: string
  /** Milliseconds to wait for the generate response's first byte; defaults to 300s. */
  requestTimeoutMs?: number
  /** Milliseconds a stream may stall before being treated as a dead connection; defaults to 300s. */
  streamIdleTimeoutMs?: number
  /**
   * Visible-model allowlist: catalog model ids shown in pickers. Empty or
   * unset means "show everything".
   */
  visibleModels?: string[]
  /**
   * Per-model visibility overrides from the settings page's checkbox list,
   * keyed by catalog id (`true` = listed, `false` = hidden). An id here
   * decides that model on its own; an id absent here follows `visibleModels`.
   */
  modelVisibility?: Record<string, boolean>
  /**
   * Custom model display names by catalog id. Only `LlmModelInfo.name`
   * changes; the model id, request body, pricing and picker order are
   * unchanged.
   */
  modelNames?: Record<string, string>
  /**
   * Custom context window for every catalog model. Blank (default) follows
   * the catalog. Whole tokens 1 – 10,000,000.
   */
  contextWindow?: number
  /** Per-model context window overrides; wins over `contextWindow`. */
  contextWindowOverrides?: Record<string, number>
  /**
   * Optional single-turn output budget cap. Blank omits `max_tokens` so
   * CoralBricks applies the model's own default output budget and fits it to
   * the remaining context. A positive value caps it below the model ceiling;
   * `0` also omits `max_tokens`.
   */
  maxOutputTokens?: number
  /**
   * Send a stable `prompt_cache_key` derived from the session id so CoralBricks'
   * automatic prompt cache finds the conversation's prefix. Defaults to true.
   */
  promptCacheKey?: boolean
  /** Explicit language for the `/coralbricks` command (`zh` or `en`); unset infers from the environment. */
  lang?: string
  /**
   * Billing mode of the configured key: `api` (pay-as-you-go, prepaid balance)
   * or `subscription` (monthly, unlimited tokens, one request at a time).
   * Defaults to `api`. The API does not expose the key's mode, so this is an
   * explicit choice.
   */
  mode?: CoralMode
  /**
   * Optional client-side cap on concurrent in-flight chat requests. Unset uses
   * the mode default: unlimited for `api`, 1 for `subscription` (add 2 for a
   * second lane). Bounds 1 – 64.
   */
  maxConcurrency?: number
  /**
   * Display label of the default account (the plan name, e.g. `Personal
   * Unlimited`). Unset keeps the mode-based name (`Coral Bricks (API)`).
   */
  label?: string
  /**
   * Extra accounts keyed by a short slug. Each becomes its own provider route
   * (`coralbricks-<id>`) with its own key, plan label, billing mode and model
   * subset, so e.g. a Personal Unlimited account and a Coding Agent Plan
   * account stay separately selectable and separately billed. The top-level
   * flat fields keep configuring the default `coralbricks` route.
   */
  accounts?: Record<string, AccountConfig>
}

/** One extra account's editable schema (rendered by the Models page editor at `accounts.<id>`). */
const AccountSchema = z.object({
  label: z.string(),
  apiKey: z.string().role('secret'),
  apiKeyEnv: z.string().role('credential-ref'),
  apiBase: z.string(),
  mode: z.union(['api', 'subscription']),
  maxConcurrency: z.number().min(1).max(MAX_CONCURRENCY_LIMIT).step(1),
})

export const Config: z<Config> = z.object(markVolatileFields({
  apiKeyEnv: z.string().role('credential-ref').default(DEFAULT_API_KEY_ENV),
  // `role('secret')` keeps a literal key out of every descriptor read. It is
  // deliberately not volatile: settings surfaces write keys through the
  // credentials seam, so a literal is composition-only.
  apiKey: z.string().role('secret'),
  apiBase: z.string(),
  modelsCachePath: z.string(),
  requestTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS),
  streamIdleTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS),
  visibleModels: z.array(z.string()),
  modelVisibility: z.dict(z.boolean()),
  modelNames: z.dict(z.string()),
  contextWindow: z.number().min(CONTEXT_WINDOW_MIN).max(CONTEXT_WINDOW_MAX).step(1),
  contextWindowOverrides: z.dict(z.number().min(CONTEXT_WINDOW_MIN).max(CONTEXT_WINDOW_MAX).step(1)),
  maxOutputTokens: z.number().min(OMIT_OUTPUT_TOKENS).max(MAX_OUTPUT_TOKEN_LIMIT).step(1),
  promptCacheKey: z.boolean().default(true),
  lang: z.string().pattern(/^(zh|en)$/),
  mode: z.union(['api', 'subscription']).default('api'),
  maxConcurrency: z.number().min(1).max(MAX_CONCURRENCY_LIMIT).step(1),
  label: z.string(),
  // The whole accounts node is ONE volatile node: the loader resolves it into
  // a single live reference (nested fields stay plain), every nested form
  // write sits beneath the mark, and the Models page editor renders each
  // account's fields at `accounts.<id>`.
  accounts: z.dict(AccountSchema),
}, ['apiKey']))

/** One resolution's complete request facts: connection plus credential reference. */
export interface ResolvedOptions {
  apiKeyEnv: CredentialRef
  /** Literal composition-level key, when present. */
  apiKey?: string
  apiBase: string
  modelsCachePath: string
  requestTimeoutMs: number
  streamIdleTimeoutMs: number
  visibleModels?: readonly string[]
  modelVisibility: Record<string, boolean>
  modelNames: Record<string, string>
  contextWindow?: number
  contextWindowOverrides: Record<string, number>
  maxOutputTokens?: number
  promptCacheKey: boolean
  lang?: 'zh' | 'en'
  mode: CoralMode
  maxConcurrency?: number
  /** Display label of the default account. */
  label?: string
  /** Raw extra-account dict; entries are sanitized by `resolveAccounts`. */
  accounts?: Record<string, unknown>
}

/**
 * Normalize an API base: trim, drop trailing slashes, reject credentials in
 * the URL, and default a bare host root to the `/v1` API prefix.
 */
export function normalizeApiBase(raw: string): string {
  const trimmed = raw.trim()
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error(`llm-coralbricks: invalid apiBase ${JSON.stringify(raw)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`llm-coralbricks: apiBase must be http(s), got ${JSON.stringify(raw)}`)
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('llm-coralbricks: apiBase must not contain a username or password; use the credential store')
  }
  url.hash = ''
  url.search = ''
  let path = url.pathname.replace(/\/+$/, '')
  if (path === '') path = '/v1'
  return `${url.origin}${path}`
}

function readBooleanMap(value: unknown): Record<string, boolean> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Record<string, boolean> = {}
  for (const [key, flag] of Object.entries(value as Record<string, unknown>)) {
    if (typeof flag === 'boolean' && key !== '') out[key] = flag
  }
  return out
}

function readStringMap(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
    if (typeof text === 'string' && key !== '' && text.trim() !== '') out[key] = text
  }
  return out
}

function readNumberMap(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Record<string, number> = {}
  for (const [key, number] of Object.entries(value as Record<string, unknown>)) {
    if (typeof number === 'number' && Number.isSafeInteger(number)
      && number >= CONTEXT_WINDOW_MIN && number <= CONTEXT_WINDOW_MAX && key !== '') {
      out[key] = number
    }
  }
  return out
}

/**
 * The one explicit resolve step from raw config to validated connection
 * facts. Programmatic construction may bypass Schemastery normalization, so
 * every default is re-judged here.
 */
export function resolveOptions(config: Config): ResolvedOptions {
  const rawBase = typeof config.apiBase === 'string' && config.apiBase.trim() !== ''
    ? config.apiBase
    : DEFAULT_API_BASE
  const apiKey = typeof config.apiKey === 'string' && config.apiKey.trim() !== '' ? config.apiKey.trim() : undefined
  return {
    apiKeyEnv: credentialRef(
      typeof config.apiKeyEnv === 'string' && config.apiKeyEnv.trim() !== '' ? config.apiKeyEnv.trim() : DEFAULT_API_KEY_ENV,
    ),
    ...(apiKey === undefined ? {} : { apiKey }),
    apiBase: normalizeApiBase(rawBase),
    modelsCachePath: typeof config.modelsCachePath === 'string' && config.modelsCachePath.trim() !== ''
      ? config.modelsCachePath
      : DEFAULT_MODELS_CACHE_PATH,
    requestTimeoutMs: typeof config.requestTimeoutMs === 'number' && config.requestTimeoutMs >= 1
      ? Math.min(config.requestTimeoutMs, MAX_TIMER_DELAY_MS)
      : DEFAULT_REQUEST_TIMEOUT_MS,
    streamIdleTimeoutMs: typeof config.streamIdleTimeoutMs === 'number' && config.streamIdleTimeoutMs >= 1
      ? Math.min(config.streamIdleTimeoutMs, MAX_TIMER_DELAY_MS)
      : DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    ...(Array.isArray(config.visibleModels)
      ? { visibleModels: config.visibleModels.filter((id): id is string => typeof id === 'string' && id !== '') }
      : {}),
    modelVisibility: readBooleanMap(config.modelVisibility),
    modelNames: readStringMap(config.modelNames),
    ...(isValidContextWindow(config.contextWindow) ? { contextWindow: config.contextWindow } : {}),
    contextWindowOverrides: readNumberMap(config.contextWindowOverrides),
    ...(isValidMaxOutputTokens(config.maxOutputTokens) ? { maxOutputTokens: config.maxOutputTokens } : {}),
    promptCacheKey: config.promptCacheKey !== false,
    ...(config.lang === 'zh' || config.lang === 'en' ? { lang: config.lang } : {}),
    mode: isCoralMode(config.mode) ? config.mode : DEFAULT_MODE,
    ...(isValidConcurrency(config.maxConcurrency) ? { maxConcurrency: config.maxConcurrency } : {}),
    ...(typeof config.label === 'string' && config.label.trim() !== '' ? { label: config.label.trim() } : {}),
    ...(typeof config.accounts === 'object' && config.accounts !== null && !Array.isArray(config.accounts)
      ? { accounts: config.accounts as Record<string, unknown> }
      : {}),
  }
}
