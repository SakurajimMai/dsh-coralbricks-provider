/**
 * CoralBricks model catalog source: live `GET /v1/models` fetch and per-scope
 * memory / on-disk cache.
 *
 * `GET /v1/models` is publicly readable (the full catalog) and returns the
 * key's enabled subset when an Authorization header is sent. The live list is
 * therefore fetched even without a key, and isolated per API base and key
 * fingerprint so distinct keys never share one another's catalog. Model ids
 * arrive namespaced as `coralbricks/<slug>`; the namespace is stripped so the
 * plugin's model ids stay the documented slugs.
 *
 * @module dsh-coralbricks-provider/catalog
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { attributionHeaders, type ModelModality } from '@deepseek-ai/dsh-llm'
import { DEFAULT_CONTEXT_WINDOW, compareModels, tierOf, type CoralModel, type ModelPricing, type ModelReasoning } from './models.ts'
import type { ResolvedOptions } from './config.ts'

/** In-memory live catalog lifetime before another fetch is attempted. */
export const CATALOG_TTL_MS = 10 * 60_000

/** On-disk cache lifetime used when the live fetch fails. */
export const CATALOG_FILE_TTL_MS = 24 * 60 * 60_000

/** Namespace prefix the public `/v1/models` contract puts on model ids. */
const MODEL_ID_NAMESPACE = /^coralbricks\//i

/** Shape persisted at `modelsCachePath`. */
interface CatalogFile {
  version: 2
  apiBase: string
  /** Fingerprint of the endpoint and optional credential. */
  scope: string
  fetchedAt: number
  models: CoralModel[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function positiveNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return undefined
}

function nonNegativeNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return undefined
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const number = positiveNumber(value)
    if (number !== undefined) return number
  }
  return undefined
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []
}

/** Strip the `coralbricks/` namespace from a live model id. */
export function normalizeModelId(id: string): string {
  return id.replace(MODEL_ID_NAMESPACE, '')
}

/** Known non-chat slugs the shared gateway also serves. */
const NON_CHAT_SLUGS = /(^|[-_])(whisper|tts|embed|rerank|clef)/i

function isChatRow(id: string, row: Record<string, unknown>): boolean {
  const endpoints = stringArray(row.endpoints)
  if (endpoints.length > 0) return endpoints.some(path => /^(?:\/)?(?:v1\/)?chat\/completions\/?$/i.test(path.trim()))
  const type = stringValue(row.type) ?? stringValue(row.task) ?? stringValue(row.object_type)
  if (type !== undefined) return /^(chat|llm|language|text-generation)$/i.test(type)
  if (NON_CHAT_SLUGS.test(id)) return false
  return true
}

function isRetired(row: Record<string, unknown>): boolean {
  const lifecycle = isRecord(row.lifecycle) ? row.lifecycle : undefined
  return lifecycle !== undefined && lifecycle.status === 'retired'
}

function parseReasoning(row: Record<string, unknown>): ModelReasoning | undefined {
  if (row.supports_reasoning === false) return undefined
  const capabilities = isRecord(row.capabilities) ? row.capabilities : undefined
  if (capabilities?.reasoning === false) return undefined
  const reasoning = isRecord(row.reasoning) ? row.reasoning : undefined
  if (reasoning !== undefined) {
    const supported = stringArray(reasoning.supported_efforts)
    const defaultEffort = stringValue(reasoning.default_effort)
    const disable = isRecord(reasoning.disable) ? reasoning.disable : undefined
    const disableEffort = disable !== undefined ? stringValue(disable.reasoning_effort) : undefined
    if (supported.length > 0 || defaultEffort !== undefined || disableEffort !== undefined) {
      const efforts: string[] = []
      const add = (value: string | undefined): void => {
        if (value !== undefined && value !== '' && !efforts.includes(value)) efforts.push(value)
      }
      add(disableEffort)
      // A default outside the thinking levels (typically `none`) is the off
      // state and sits at the bottom of the list.
      if (defaultEffort !== undefined && !supported.includes(defaultEffort)) add(defaultEffort)
      for (const effort of supported) add(effort)
      add(defaultEffort)
      return {
        efforts,
        ...(defaultEffort !== undefined ? { defaultEffort } : {}),
        mandatory: reasoning.mandatory === true,
      }
    }
  }
  const capable = row.supports_reasoning === true || capabilities?.reasoning === true
  if (!capable) return undefined
  return { efforts: ['none', 'low', 'high', 'max'], mandatory: false }
}

function parseInputModalities(row: Record<string, unknown>): readonly ModelModality[] {
  if (row.supports_image_input === true) return ['text', 'image']
  const declared = stringArray(row.input_modalities)
  const modalities = declared.length > 0 ? declared : stringArray(row.modalities)
  if (modalities.length > 0) return modalities.includes('image') ? ['text', 'image'] : ['text']
  return ['text']
}

function parsePricing(row: Record<string, unknown>): ModelPricing | undefined {
  const pricing = isRecord(row.pricing) ? row.pricing : undefined
  if (pricing !== undefined) {
    const inputPerM = nonNegativeNumber(pricing.input)
    const outputPerM = nonNegativeNumber(pricing.output)
    if (inputPerM !== undefined && outputPerM !== undefined) {
      return {
        inputPerM,
        outputPerM,
        cacheReadPerM: nonNegativeNumber(pricing.cached_input) ?? inputPerM,
      }
    }
  }
  return undefined
}

/**
 * Parse a live `/v1/models` answer into sorted chat models. Non-chat and
 * retired rows are dropped from the chat picker.
 */
export function mergeLiveCatalog(rows: readonly unknown[]): CoralModel[] {
  const merged: CoralModel[] = []
  const seen = new Set<string>()
  for (const value of rows) {
    if (!isRecord(value)) continue
    const rawId = stringValue(value.id)
    if (rawId === undefined) continue
    const id = normalizeModelId(rawId)
    if (id === '' || seen.has(id) || !isChatRow(id, value) || isRetired(value)) continue
    seen.add(id)
    const name = stringValue(value.name) ?? stringValue(value.display_name) ?? id
    const contextWindow = firstNumber(
      value.context_length, value.context_window, value.contextWindow, value.max_context_tokens,
    ) ?? DEFAULT_CONTEXT_WINDOW
    const maxOutputTokens = firstNumber(
      value.max_output_tokens, value.max_completion_tokens, value.max_tokens, value.maxOutputTokens,
    )
    const reasoning = parseReasoning(value)
    const pricing = parsePricing(value)
    merged.push({
      id,
      name,
      tier: tierOf(name),
      contextWindow,
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      inputModalities: parseInputModalities(value),
      ...(reasoning === undefined ? {} : { reasoning }),
      ...(pricing === undefined ? {} : { pricing }),
      live: true,
    })
  }
  return merged.sort(compareModels)
}

function parseCatalogFile(value: unknown): CatalogFile | undefined {
  if (!isRecord(value) || value.version !== 2 || typeof value.apiBase !== 'string'
    || typeof value.scope !== 'string' || !Number.isSafeInteger(value.fetchedAt) || !Array.isArray(value.models)) return undefined
  if (!value.models.every(row => isRecord(row) && typeof row.id === 'string' && row.id.trim()
    && typeof row.name === 'string' && ['fast', 'value', 'standard'].includes(String(row.tier))
    && Number.isSafeInteger(row.contextWindow) && Number(row.contextWindow) > 0
    && Array.isArray(row.inputModalities) && row.inputModalities.includes('text')
    && (row.reasoning === undefined || (isRecord(row.reasoning) && Array.isArray(row.reasoning.efforts)
      && row.reasoning.efforts.every(e => typeof e === 'string'))))) return undefined
  return value as unknown as CatalogFile
}

/** Dependencies the catalog source needs. */
export interface CatalogDeps {
  options: () => ResolvedOptions
  /** Resolve the configured API key; undefined when none is configured. */
  resolveApiKey: () => Promise<string | undefined>
  fetch?: typeof fetch
  now?: () => number
  /** Override the in-memory TTL (tests). */
  ttlMs?: number
  /** Notified when a live refresh changes the cached catalog for a scope. */
  onChange?: () => void
}

/**
 * Per-call catalog identity: one account's endpoint and key. Unset fields
 * follow the global options, so the default account passes nothing.
 */
export interface CatalogIdentity {
  /** Account API base override. */
  apiBase?: string
  /** Explicit key for this identity (already resolved). */
  apiKey?: string
}

/**
 * The plugin's one catalog source: synchronous snapshot view, asynchronous
 * live refresh, and the on-disk cache.
 */
export class ModelCatalog {
  private readonly memory = new Map<string, { apiBase: string; scope: string; fetchedAt: number; models: readonly CoralModel[] }>()
  private readonly loading = new Map<string, Promise<void>>()
  private readonly deps: CatalogDeps
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly ttlMs: number

  constructor(deps: CatalogDeps) {
    this.deps = deps
    this.fetchImpl = deps.fetch ?? globalThis.fetch
    this.now = deps.now ?? Date.now
    this.ttlMs = deps.ttlMs ?? CATALOG_TTL_MS
  }

  /** The best catalog known right now without I/O. */
  current(): readonly CoralModel[] {
    // A public catalog is a safe fallback for any key; a different key's
    // enabled subset is not. The requested identity is available to list(),
    // so current() may expose only the public scope, never another key's list.
    return this.publicOrEmpty(this.deps.options())
  }

  /** One exact catalog model, or undefined for an unlisted id. */
  get(id: string): CoralModel | undefined {
    return this.current().find(model => model.id === id)
  }

  /**
   * Return the catalog, refreshing it from the live endpoint when the cache is
   * stale or the key presence changed. Never rejects: failures fall back to
   * the on-disk cache and then the snapshot. `identity` scopes the answer to
   * one account's endpoint and key.
   */
  async list(signal?: AbortSignal, identity?: CatalogIdentity): Promise<readonly CoralModel[]> {
    const options = this.effectiveOptions(identity)
    const key = identity?.apiKey ?? await this.deps.resolveApiKey().catch(() => undefined)
    const scope = this.scopeFor(options, key)
    await this.loadFile(options, scope)
    const cached = this.memory.get(scope)
    if (this.isFresh(options, scope)) return cached!.models
    let loading = this.loading.get(scope)
    if (loading === undefined) {
      loading = this.refreshWithKey(options, key, scope, signal)
        .then(() => {}, () => {})
        .finally(() => { this.loading.delete(scope) })
      this.loading.set(scope, loading)
    }
    try {
      await loading
    } catch {
      // refreshWithKey() already falls back; this only guards an unexpected throw.
    }
    return this.catalogForScope(options, scope) ?? this.publicOrEmpty(options)
  }

  /** Force one live fetch (used by the settings page's refresh button). */
  async refresh(options = this.deps.options(), signal?: AbortSignal, identity?: CatalogIdentity): Promise<readonly CoralModel[]> {
    const effective = identity === undefined ? options : this.effectiveOptions(identity)
    const key = identity?.apiKey ?? await this.deps.resolveApiKey().catch(() => undefined)
    const scope = this.scopeFor(effective, key)
    return this.refreshWithKey(effective, key, scope, signal)
  }

  /** Merge one account's endpoint override into the global options. */
  private effectiveOptions(identity: CatalogIdentity | undefined): ResolvedOptions {
    const options = this.deps.options()
    if (identity?.apiBase === undefined) return options
    return { ...options, apiBase: identity.apiBase }
  }

  private async refreshWithKey(
    options: ResolvedOptions,
    key: string | undefined,
    scope: string,
    signal?: AbortSignal,
  ): Promise<readonly CoralModel[]> {
    try {
      const models = await this.fetchLive(options.apiBase, key, signal)
      if (models.length > 0 || key !== undefined) {
        const previous = this.memory.get(scope)?.models
        const changed = previous !== undefined && JSON.stringify(previous) !== JSON.stringify(models)
        const fetchedAt = this.now()
        this.memory.set(scope, { apiBase: options.apiBase, scope, fetchedAt, models })
        await this.writeFile(this.cachePath(options, scope), {
          version: 2, apiBase: options.apiBase, scope, fetchedAt, models: [...models],
        })
        if (changed) this.deps.onChange?.()
      }
    } catch {
      // Keep this exact key's known catalog; never fall across to a different
      // key's enabled subset. The cached public catalog is the only safe
      // fallback for a cold key scope.
    }
    return this.catalogForScope(options, scope) ?? this.publicOrEmpty(options)
  }

  /** Drop the in-memory live catalog (e.g. after an API base change). */
  invalidate(): void {
    this.memory.clear()
  }

  private scopeFor(options: ResolvedOptions, key: string | undefined): string {
    const digest = createHash('sha256').update(JSON.stringify([options.apiBase, key])).digest('hex')
    return `${key === undefined ? 'public' : 'key'}:${digest}`
  }

  private cachePath(options: ResolvedOptions, scope: string): string {
    const suffix = scope.slice(-16)
    const path = options.modelsCachePath
    const dot = path.lastIndexOf('.')
    const slash = path.lastIndexOf('/')
    return dot > slash ? `${path.slice(0, dot)}.${suffix}${path.slice(dot)}` : `${path}.${suffix}`
  }

  private isFresh(options: ResolvedOptions, scope: string): boolean {
    const cached = this.memory.get(scope)
    return cached !== undefined
      && cached.apiBase === options.apiBase
      && cached.scope === scope
      && this.now() - cached.fetchedAt < this.ttlMs
  }

  private async loadFile(options: ResolvedOptions, scope: string): Promise<void> {
    if (this.memory.has(scope)) return
    try {
      const text = await readFile(this.cachePath(options, scope), 'utf8')
      const file = parseCatalogFile(JSON.parse(text) as unknown)
      if (file === undefined || file.apiBase !== options.apiBase || file.scope !== scope) return
      if (file.fetchedAt > this.now() || this.now() - file.fetchedAt > CATALOG_FILE_TTL_MS) return
      this.memory.set(scope, { apiBase: file.apiBase, scope, fetchedAt: file.fetchedAt, models: file.models })
    } catch {
      // Missing or malformed cache: the snapshot covers it.
    }
  }

  private publicOrEmpty(options: ResolvedOptions): readonly CoralModel[] {
    return this.catalogForScope(options, this.scopeFor(options, undefined)) ?? []
  }

  private catalogForScope(options: ResolvedOptions, scope: string): readonly CoralModel[] | undefined {
    const cached = this.memory.get(scope)
    return cached?.apiBase === options.apiBase && this.now() - cached.fetchedAt <= CATALOG_FILE_TTL_MS ? cached.models : undefined
  }

  private async writeFile(path: string, file: CatalogFile): Promise<void> {
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch {
      // A read-only home or sandbox must not fail the catalog.
    }
  }

  private async fetchLive(apiBase: string, apiKey: string | undefined, signal?: AbortSignal): Promise<CoralModel[]> {
    const timeout = AbortSignal.timeout(15_000)
    const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
    const headers: Record<string, string> = {
      ...attributionHeaders(),
      accept: 'application/json',
    }
    if (apiKey !== undefined) headers.authorization = `Bearer ${apiKey}`
    const response = await this.fetchImpl(`${apiBase}/models`, { method: 'GET', headers, signal: combined })
    if (!response.ok) throw new Error(`GET ${apiBase}/models answered HTTP ${response.status}`)
    const body: unknown = await response.json()
    const rows = Array.isArray(body)
      ? body
      : isRecord(body) && Array.isArray(body.data)
        ? body.data
        : isRecord(body) && Array.isArray(body.models)
          ? body.models
          : undefined
    if (!rows || rows.some(row => !isRecord(row) || !stringValue(row.id))) throw new Error('Invalid model catalog')
    return mergeLiveCatalog(rows)
  }
}
