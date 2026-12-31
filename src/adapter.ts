/**
 * DeepSeek Harness LLM adapter for CoralBricks' OpenAI-compatible inference
 * API.
 *
 * Unofficial, community-maintained integration. You need your own CoralBricks
 * account and API key (`cb_...`), and CoralBricks' terms apply.
 *
 * The adapter is free of cordis/schemastery: it receives a per-request options
 * thunk and an API-key resolver from the plugin entry, so a settings change
 * reaches the very next request.
 *
 * @module dsh-coralbricks-provider/adapter
 */

import {
  attributionHeaders,
  LlmAdapter,
  LlmError,
  ReasoningEffortId,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
  type TokenUsage,
} from '@deepseek-ai/dsh-llm'
import type { AttachmentStore, ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment'
import type { ResolvedOptions } from './config.ts'
import { accountForRoute, type CoralAccount } from './accounts.ts'
import type { ModelCatalog, CatalogIdentity } from './catalog.ts'
import {
  DEFAULT_CONTEXT_WINDOW,
  effectiveContextWindow,
  effectiveMaxOutputTokens,
  effectiveModelName,
  modelBadge,
  toModelInfo,
  type CoralModel,
  type ModelReasoning,
} from './models.ts'
import { createImageReader, requestImageTarget } from './messages.ts'
import { buildChatBody } from './request.ts'
import { errorFromResponse, errorFromStreamEvent, errorFromThrown, parseErrorBody } from './errors.ts'
import { readChatStream, handleChatEvent } from './stream.ts'
import { fetchQuota, type CoralQuota } from './quota.ts'
import { DEFAULT_ACCOUNT_ID, DEFAULT_ROUTE } from './accounts.ts'

/** The single provider route this plugin owns. */
export const PROVIDER = 'coralbricks'

/** Human-readable provider name. */
export const PROVIDER_NAME = 'Coral Bricks'

/** Human-readable provider name for a billing mode. */
export function providerNameFor(mode: 'api' | 'subscription'): string {
  return mode === 'subscription' ? `${PROVIDER_NAME} (Subscription)` : `${PROVIDER_NAME} (API)`
}

/** Provider display name for one account: label wins, else the mode name. */
export function accountDisplayName(account: Pick<CoralAccount, 'label' | 'mode'>): string {
  return account.label !== undefined ? `${PROVIDER_NAME} · ${account.label}` : providerNameFor(account.mode)
}

interface LaneWaiter {
  limit: number
  resolve: (release: () => void) => void
  reject: (error: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

/** How long one header-wait / body-read may take when the caller sets no signal. */
export const QUOTA_TIMEOUT_MS = 15_000

const EFFORT_NAMES: Record<string, string> = {
  none: 'Off',
  low: 'Low',
  high: 'High',
  max: 'Max',
}

/** Adapter dependencies wired by the plugin entry. */
export interface CoralBricksAdapterDeps {
  /** Current resolved global options, read per request. */
  options: () => ResolvedOptions
  /** Current account list, read per request (default + configured extras). */
  accounts: () => readonly CoralAccount[]
  /** Resolve one account's API key (literal, credential store, or launch environment). */
  resolveAccountKey: (account: CoralAccount) => Promise<string | undefined>
  /** The shared model catalog (scoped per endpoint + key). */
  catalog: ModelCatalog
  /** Durable attachment service, when the profile mounts one. */
  resolveAttachments?: () => AttachmentStore | undefined
  fetch?: typeof fetch
}

function fallbackModel(id: string): CoralModel {
  return {
    id,
    name: id,
    tier: 'standard',
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    inputModalities: ['text'],
  }
}

function reasoningInfo(reasoning: ModelReasoning | undefined): LlmResolvedModelInfo['reasoning'] | undefined {
  if (reasoning === undefined || reasoning.efforts.length === 0) return undefined
  const efforts = reasoning.efforts.map(effort => ({
    id: ReasoningEffortId(effort),
    name: EFFORT_NAMES[effort] ?? effort,
  }))
  const defaultEffort = reasoning.defaultEffort !== undefined && reasoning.efforts.includes(reasoning.defaultEffort)
    ? ReasoningEffortId(reasoning.defaultEffort)
    : undefined
  return {
    efforts,
    ...(defaultEffort === undefined ? {} : { defaultEffort }),
  }
}

/** The CoralBricks LLM adapter. */
export class CoralBricksAdapter extends LlmAdapter {
  private readonly deps: CoralBricksAdapterDeps
  private readonly fetchImpl: typeof fetch
  /** In-flight chat requests counted against each account's client-side lane cap. */
  private readonly lanes = new Map<string, { active: number; waiters: LaneWaiter[] }>()

  constructor(deps: CoralBricksAdapterDeps) {
    super()
    this.deps = deps
    this.fetchImpl = deps.fetch ?? globalThis.fetch
  }

  /** The account one provider route serves, or a clear failure for a stale route. */
  accountFor(provider: string): CoralAccount {
    const account = accountForRoute(this.deps.accounts(), provider)
    if (account === undefined) {
      throw new LlmError(
        `llm-coralbricks: provider route "${provider}" is not configured;`
        + ' add it back under config.accounts or pick another Coral Bricks account',
        'NO_ADAPTER',
      )
    }
    return account
  }

  /** The per-request catalog identity for one account. */
  private identityFor(account: CoralAccount): CatalogIdentity {
    return {
      ...(account.apiBaseOverride === undefined ? {} : { apiBase: account.apiBaseOverride }),
      ...(account.apiKey === undefined ? {} : { apiKey: account.apiKey }),
    }
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: accountDisplayName(this.accountFor(provider)) }
  }

  /**
   * Client-side lane cap for one request. A subscription key takes one
   * request at a time (a second lane can be added); the pay-as-you-go API is
   * limited by the account instead, so it has no client-side cap unless
   * `maxConcurrency` is set.
   */
  private concurrencyLimit(account: CoralAccount): number {
    if (account.maxConcurrency !== undefined) return account.maxConcurrency
    return account.mode === 'subscription' ? 1 : 0
  }

  private laneState(accountId: string): { active: number; waiters: LaneWaiter[] } {
    let state = this.lanes.get(accountId)
    if (state === undefined) {
      state = { active: 0, waiters: [] }
      this.lanes.set(accountId, state)
    }
    return state
  }

  private makeLaneRelease(accountId: string): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.releaseLane(accountId)
    }
  }

  private grantLane(accountId: string): () => void {
    this.laneState(accountId).active += 1
    return this.makeLaneRelease(accountId)
  }

  private releaseLane(accountId: string): void {
    const state = this.laneState(accountId)
    state.active = Math.max(0, state.active - 1)
    while (state.waiters.length > 0) {
      const next = state.waiters[0]!
      if (state.active >= next.limit) break
      state.waiters.shift()
      if (next.signal !== undefined && next.onAbort !== undefined) {
        next.signal.removeEventListener('abort', next.onAbort)
      }
      state.active += 1
      next.resolve(this.makeLaneRelease(accountId))
    }
  }

  private async acquireLane(account: CoralAccount, signal?: AbortSignal): Promise<() => void> {
    const limit = this.concurrencyLimit(account)
    if (limit <= 0) return () => {}
    signal?.throwIfAborted()
    const state = this.laneState(account.id)
    if (state.active < limit) return this.grantLane(account.id)
    return await new Promise<() => void>((resolve, reject) => {
      const waiter: LaneWaiter = { limit, resolve, reject, ...(signal === undefined ? {} : { signal }) }
      if (signal !== undefined) {
        waiter.onAbort = () => {
          const index = state.waiters.indexOf(waiter)
          if (index >= 0) state.waiters.splice(index, 1)
          reject(new LlmError('CoralBricks request aborted while waiting for a free lane', 'ABORTED'))
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      state.waiters.push(waiter)
    })
  }

  override imageRequestTarget(_provider: string, _model: string, image: ImageAttachmentRef): ImageRequestTarget {
    return requestImageTarget(image)
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const account = this.accountFor(provider)
    const models = await this.deps.catalog.list(undefined, this.identityFor(account))
    const resolved = this.deps.options()
    const out: LlmModelInfo[] = []
    for (const model of models) {
      const info = toModelInfo(provider, model, {
        modelNames: resolved.modelNames,
        modelVisibility: resolved.modelVisibility,
        ...(resolved.visibleModels === undefined ? {} : { visibleModels: resolved.visibleModels }),
      })
      if (info !== undefined) out.push(info)
    }
    return out
  }

  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    const account = this.accountFor(provider)
    const models = await this.deps.catalog.list(signal, this.identityFor(account))
    const resolved = this.deps.options()
    const found = models.find(candidate => candidate.id === model)
      ?? (this.deps.catalog.get(model) as CoralModel | undefined)
      ?? fallbackModel(model)
    const name = effectiveModelName(found, resolved.modelNames)
    const contextWindow = effectiveContextWindow(found, resolved.contextWindow, resolved.contextWindowOverrides)
    const maxTokens = effectiveMaxOutputTokens(found, resolved.maxOutputTokens)
    const reasoning = reasoningInfo(found.reasoning)
    return {
      provider,
      id: found.id,
      name,
      description: `CoralBricks ${found.tier} tier`,
      inputModalities: found.inputModalities,
      badge: modelBadge(found),
      context: { contextWindow },
      ...(maxTokens === undefined ? {} : { defaultMaxTokens: maxTokens }),
      ...(reasoning === undefined ? {} : { reasoning }),
    }
  }

  override async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    const signal = options.signal
    const account = this.accountFor(options.provider)
    const resolved = this.deps.options()
    const apiKey = account.apiKey ?? await this.deps.resolveAccountKey(account)
    if (apiKey === undefined) {
      throw new LlmError(
        `llm-coralbricks: no API key for provider route "${options.provider}" (account "${account.id}");`
        + ` store ${account.apiKeyEnv} through the credentials service (the web settings page writes it),`
        + ` export ${account.apiKeyEnv} in the launching environment, or set that account's config.apiKey.`
        + ' Create a key at https://www.coralbricks.ai/api-keys.',
        'MISSING_CREDENTIAL',
      )
    }
    const identity = this.identityFor(account)
    const models = await this.deps.catalog.list(signal, identity)
    const model = models.find(candidate => candidate.id === options.model)
      ?? (this.deps.catalog.get(options.model) as CoralModel | undefined)
      ?? fallbackModel(options.model)
    const attachments = this.deps.resolveAttachments?.()
    const readImage = attachments !== undefined && model.inputModalities.includes('image')
      ? createImageReader(attachments, signal)
      : undefined
    const body = await buildChatBody({
      options,
      model,
      resolved,
      ...(readImage === undefined ? {} : { readImage }),
    })

    const releaseLane = await this.acquireLane(account, signal)
    try {
    const timeoutController = new AbortController()
    const headerTimer = setTimeout(() => {
      timeoutController.abort(new LlmError(
        `CoralBricks did not respond within ${resolved.requestTimeoutMs}ms`,
        'TIMEOUT',
      ))
    }, resolved.requestTimeoutMs)
    const combinedSignal = signal === undefined
      ? timeoutController.signal
      : AbortSignal.any([signal, timeoutController.signal])
    let response: Response
    const apiBase = account.apiBaseOverride ?? resolved.apiBase
    try {
      response = await this.fetchImpl(`${apiBase}/chat/completions`, {
        method: 'POST',
        headers: {
          ...attributionHeaders(),
          accept: 'text/event-stream',
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: combinedSignal,
      })
    } catch (error: unknown) {
      clearTimeout(headerTimer)
      throw errorFromThrown(error, signal)
    }
    clearTimeout(headerTimer)

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw errorFromResponse(response.status, text, response.headers)
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream')) {
      const text = await response.text().catch(() => '')
      const parsed = parseErrorBody(text)
      if (parsed.code !== undefined || /"error"\s*:/.test(text)) {
        throw errorFromStreamEvent({ message: parsed.message, ...(parsed.code === undefined ? {} : { code: parsed.code }) }, response.status)
      }
      throw new LlmError('CoralBricks answered a streaming request without an event stream', 'MALFORMED_RESPONSE')
    }
    yield* readChatStream(response, {
      ...(signal === undefined ? {} : { signal }),
      idleTimeoutMs: resolved.streamIdleTimeoutMs,
      status: response.status,
    })
    } finally {
      releaseLane()
    }
  }

  /**
   * Fetch one account's remaining prepaid balance. The key comes from the
   * account's own config unless the caller supplies one explicitly.
   */
  async getQuota(accountId = DEFAULT_ACCOUNT_ID, apiKey?: string): Promise<CoralQuota> {
    const resolved = this.deps.options()
    const account = this.accountFor(accountId === DEFAULT_ACCOUNT_ID ? DEFAULT_ROUTE : `${PROVIDER}-${accountId}`)
    const key = apiKey ?? account.apiKey ?? await this.deps.resolveAccountKey(account)
    if (key === undefined) {
      throw new LlmError(
        `llm-coralbricks: no API key for provider route "${account.route}" (account "${account.id}");`
        + ` store ${account.apiKeyEnv} or export it.`,
        'MISSING_CREDENTIAL',
      )
    }
    const apiBase = account.apiBaseOverride ?? resolved.apiBase
    return fetchQuota(apiBase, key, { fetch: this.fetchImpl })
  }

  /** One live connectivity probe of one account's configured gateway. */
  async probe(accountId = DEFAULT_ACCOUNT_ID): Promise<{ ok: boolean; status?: number; error?: string }> {
    const resolved = this.deps.options()
    const account = this.accountFor(accountId === DEFAULT_ACCOUNT_ID ? DEFAULT_ROUTE : `${PROVIDER}-${accountId}`)
    const key = account.apiKey ?? await this.deps.resolveAccountKey(account)
    if (key === undefined) return { ok: false, error: 'missing API key' }
    const apiBase = account.apiBaseOverride ?? resolved.apiBase
    try {
      const response = await this.fetchImpl(`${apiBase}/models`, {
        method: 'GET',
        headers: {
          ...attributionHeaders(),
          accept: 'application/json',
          authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS),
      })
      return response.ok ? { ok: true, status: response.status } : { ok: false, status: response.status, error: `HTTP ${response.status}` }
    } catch (error: unknown) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

export type { TokenUsage }
export { handleChatEvent }
