/**
 * Settings page controller for `llm-coralbricks`: staged drafts over the
 * Host settings namespace, the write-only API key over the credentials
 * remote, the Host-served model catalog and the prepaid balance.
 *
 * The controller is React-free; the page subscribes to its snapshot store
 * through the slot's `useCoralSettings` hook.
 *
 * @module dsh-coralbricks-provider/client/settings
 */

import {
  CONTEXT_WINDOW_MAX,
  CONTEXT_WINDOW_MIN,
  DEFAULT_API_KEY_ENV,
  DEFAULT_MODE,
  MAX_CONCURRENCY_LIMIT,
  MAX_OUTPUT_TOKEN_LIMIT,
  OMIT_OUTPUT_TOKENS,
  isCoralMode,
  isValidContextWindow,
  isValidMaxOutputTokens,
  parseTokenCount,
  type CoralMode,
} from '../limits.ts'
import { readableErrorText } from '../readable-error.ts'
import type {
  CatalogModelOption,
  CredentialsApi,
  RemoteEnvelope,
  SettingsMutationReport,
  SettingsPathOp,
  SettingsScope,
} from './settings-contract.ts'
import type { CoralCatalog, CoralProbeWire, CoralQuotaWire } from '../wire.ts'

/** The settings namespace the plugin registers (host half, src/index.ts). */
export const CORAL_NS = 'llm-coralbricks'

/** One editable text field's staged state. */
export interface StagedFieldState {
  /** Live draft text the input shows. */
  text: string
  /** Whether the draft differs from the stored value. */
  dirty: boolean
  /** Why the draft fails validation; undefined when valid. */
  invalid?: 'format' | 'tooSmall' | 'tooLarge'
}

/** One catalog model row in the settings page. */
export interface ModelRowState {
  id: string
  name: string
  tier: string
  contextWindow: number
  maxOutputTokens?: number
  inputModalities: string[]
  pricing?: { inputPerM: number; cacheReadPerM: number; outputPerM: number }
  reasoning?: string[]
  visible: boolean
  nameDraft: string
  contextDraft: string
  contextInvalid?: 'format' | 'tooSmall' | 'tooLarge'
}

/** Prepaid balance panel state. */
export interface QuotaState {
  loading: boolean
  value?: CoralQuotaWire
  error?: string
}

/** Connectivity probe state. */
export interface ProbeState {
  status: 'idle' | 'checking' | 'ok' | 'failed'
  message?: string
}

/** The page's full state face. */
export interface PageState {
  status: 'loading' | 'ready' | 'unavailable'
  available: boolean
  writable: boolean
  revision?: number
  apiKeyEnv: string
  apiKeyConfigured: boolean
  apiKeyKnown: boolean
  apiKeyWritable: boolean
  apiKeyPreview?: string
  apiBase: StagedFieldState
  contextWindow: StagedFieldState
  maxOutputTokens: StagedFieldState
  promptCacheKey: boolean
  promptCacheKeyDirty: boolean
  /** Billing mode of the configured key. */
  mode: CoralMode
  modeDirty: boolean
  /** Optional client-side concurrency cap; blank follows the mode default. */
  maxConcurrency: StagedFieldState
  models: ModelRowState[]
  catalogLoading: boolean
  catalogError?: string
  dirty: boolean
  invalid: boolean
  saving: boolean
  saveError?: string
  savedCount: number
  quota: QuotaState
  probe: ProbeState
}

/** Remote calls the controller needs. */
export interface CoralSettingsApi {
  credentials: CredentialsApi
  models(): Promise<RemoteEnvelope<CoralCatalog>>
  quota(): Promise<RemoteEnvelope<CoralQuotaWire>>
  probe(): Promise<RemoteEnvelope<CoralProbeWire>>
}

interface StoredConfig {
  apiKeyEnv?: string
  apiBase?: string
  visibleModels?: string[]
  modelVisibility?: Record<string, boolean>
  modelNames?: Record<string, string>
  contextWindow?: number
  contextWindowOverrides?: Record<string, number>
  maxOutputTokens?: number
  promptCacheKey?: boolean
  mode?: CoralMode
  maxConcurrency?: number
}

interface Drafts {
  apiBase?: string
  contextWindow?: string
  maxOutputTokens?: string
  promptCacheKey?: boolean
  mode?: CoralMode
  maxConcurrency?: string
  visibility?: Record<string, boolean>
  showAll?: boolean
  names?: Record<string, string>
  contextOverrides?: Record<string, string>
}

interface CredentialState {
  known: boolean
  configured: boolean
  writable: boolean
  preview?: string
}

function storedOf(value: Record<string, unknown> | undefined): StoredConfig {
  return (value ?? {}) as StoredConfig
}

function isValidApiBaseDraft(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return true
  try {
    const url = new URL(trimmed)
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && url.username === ''
      && url.password === ''
  } catch {
    return false
  }
}

function isValidKey(value: string): boolean {
  return value.length > 0 && /^[\x21-\x7E]+$/.test(value)
}

function sameMap(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const aKeys = Object.keys(a).sort()
  const bKeys = Object.keys(b).sort()
  if (aKeys.length !== bKeys.length) return false
  for (let i = 0; i < aKeys.length; i += 1) {
    const key = aKeys[i]!
    if (key !== bKeys[i] || a[key] !== b[key]) return false
  }
  return true
}

function isValidConcurrencyValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_CONCURRENCY_LIMIT
}

/** Validate one numeric draft text against an inclusive range. */
function validateNumber(
  text: string,
  min: number,
  max: number,
  allowEmpty: boolean,
): { value?: number; invalid?: 'format' | 'tooSmall' | 'tooLarge' } {
  const trimmed = text.trim()
  if (trimmed === '') return allowEmpty ? {} : { invalid: 'format' }
  const value = parseTokenCount(trimmed)
  if (value === undefined) return { invalid: 'format' }
  if (value < min) return { invalid: 'tooSmall' }
  if (value > max) return { invalid: 'tooLarge' }
  return { value }
}

/** The settings page controller. */
export class CoralSettingsController {
  private readonly scope: SettingsScope<Record<string, unknown>>
  private readonly api: CoralSettingsApi
  private readonly store: {
    getSnapshot(): PageState
    subscribe(listener: () => void): () => void
    set(value: PageState): void
  }
  private readonly listeners = new Set<() => void>()
  private drafts: Drafts = {}
  private catalog: CatalogModelOption[] = []
  private catalogLoading = false
  private catalogError: string | undefined
  private credential: CredentialState = { known: false, configured: false, writable: false }
  private quota: QuotaState = { loading: false }
  private probeState: ProbeState = { status: 'idle' }
  private saving = false
  private saveError: string | undefined
  private savedCount = 0
  private disposed = false
  private unsubscribeScope: (() => void) | undefined

  constructor(scope: SettingsScope<Record<string, unknown>>, api: CoralSettingsApi) {
    this.scope = scope
    this.api = api
    let snapshot = this.project()
    this.store = {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
      set: (next) => {
        if (Object.is(next, snapshot)) return
        snapshot = next
        for (const listener of this.listeners) {
          try { listener() } catch (error: unknown) {
            console.error('[dsh-coralbricks-provider] settings subscriber failed:', error)
          }
        }
      },
    }
    this.unsubscribeScope = scope.subscribe(() => { this.publish() })
  }

  getSnapshot(): PageState {
    return this.store.getSnapshot()
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener)
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribeScope?.()
    this.unsubscribeScope = undefined
  }

  /** Re-read the Host settings document. */
  refreshSettings(): void {
    this.scopeRefresh()
  }

  /** Refresh the redacted credential state. */
  async refreshCredentials(): Promise<void> {
    const ref = this.apiKeyRef()
    try {
      const result = await this.api.credentials.describe([ref])
      if (this.disposed) return
      if (result.ok) {
        const info = result.value[ref]
        this.credential = {
          known: true,
          configured: info?.configured === true,
          writable: info?.writable === true,
          ...(info?.preview === undefined ? {} : { preview: info.preview }),
        }
        if (this.credential.configured && this.storedMode() === 'api' && this.currentMode() === 'api') {
          if (this.quota.value === undefined && !this.quota.loading) void this.refreshQuota({ auto: true })
        }
      } else {
        this.credential = { ...this.credential, known: false }
      }
    } catch {
      if (this.disposed) return
      this.credential = { ...this.credential, known: false }
    }
    this.publish()
  }

  /** Load the Host-served model catalog. */
  async refreshCatalog(): Promise<void> {
    this.catalogLoading = true
    this.catalogError = undefined
    this.publish()
    try {
      const result = await this.api.models()
      if (this.disposed) return
      if (result.ok) {
        this.catalog = result.value.models
        this.catalogError = undefined
      } else {
        this.catalogError = result.error?.message ?? 'model catalog unavailable'
      }
    } catch (error: unknown) {
      if (this.disposed) return
      this.catalogError = readableErrorText(error)
    }
    this.catalogLoading = false
    this.publish()
  }

  /** Refresh the prepaid balance (API mode only). */
  async refreshQuota(options: { auto?: boolean } = {}): Promise<void> {
    if (this.quota.loading) return
    if (this.currentMode() === 'subscription') {
      this.quota = { loading: false }
      this.publish()
      return
    }
    if (options.auto === true && !this.credential.configured) return
    this.quota = { loading: true, ...(this.quota.value === undefined ? {} : { value: this.quota.value }) }
    this.publish()
    try {
      const result = await this.api.quota()
      if (this.disposed) return
      if (result.ok) this.quota = { loading: false, value: result.value }
      else {
        this.quota = {
          loading: false,
          ...(this.quota.value === undefined ? {} : { value: this.quota.value }),
          error: result.error?.message ?? 'quota unavailable',
        }
      }
    } catch (error: unknown) {
      if (this.disposed) return
      this.quota = {
        loading: false,
        ...(this.quota.value === undefined ? {} : { value: this.quota.value }),
        error: readableErrorText(error),
      }
    }
    this.publish()
  }

  /** Run one live connectivity probe. */
  async probe(): Promise<void> {
    this.probeState = { status: 'checking' }
    this.publish()
    try {
      const result = await this.api.probe()
      if (this.disposed) return
      if (result.ok && result.value.ok) {
        this.probeState = { status: 'ok' }
      } else {
        this.probeState = {
          status: 'failed',
          message: result.ok
            ? (result.value.error ?? (result.value.status === undefined ? 'connection failed' : `HTTP ${result.value.status}`))
            : (result.error?.message ?? 'connection failed'),
        }
      }
    } catch (error: unknown) {
      if (this.disposed) return
      this.probeState = { status: 'failed', message: readableErrorText(error) }
    }
    this.publish()
  }

  /** Stage one text field draft. */
  edit(field: 'apiBase' | 'contextWindow' | 'maxOutputTokens' | 'maxConcurrency', text: string): void {
    this.drafts = { ...this.drafts, [field]: text }
    this.publish()
  }

  /** Stage the billing mode. */
  editMode(mode: CoralMode): void {
    this.drafts = { ...this.drafts, mode }
    this.publish()
  }

  /** Stage one model's custom display name. */
  editModelName(id: string, text: string): void {
    const current = this.drafts.names ?? { ...(this.stored().modelNames ?? {}) }
    this.drafts = { ...this.drafts, names: { ...current, [id]: text } }
    this.publish()
  }

  /** Stage one model's context-window override. */
  editContextOverride(id: string, text: string): void {
    const stored = this.stored().contextWindowOverrides ?? {}
    const current = this.drafts.contextOverrides ?? Object.fromEntries(
      Object.entries(stored).map(([key, value]) => [key, String(value)]),
    )
    this.drafts = { ...this.drafts, contextOverrides: { ...current, [id]: text } }
    this.publish()
  }

  /** Stage one model's picker visibility. */
  toggleModel(id: string, visible: boolean): void {
    const current = this.drafts.visibility ?? this.effectiveVisibility()
    this.drafts = { ...this.drafts, visibility: { ...current, [id]: visible } }
    this.publish()
  }

  /** Stage the prompt-cache-key switch. */
  setPromptCacheKey(value: boolean): void {
    this.drafts = { ...this.drafts, promptCacheKey: value }
    this.publish()
  }

  /** Stage visibility only, including models discovered before saving. */
  resetModels(): void {
    this.drafts = { ...this.drafts, visibility: {}, showAll: true }
    this.publish()
  }

  /** Drop every staged draft. */
  discard(): void {
    this.drafts = {}
    this.saveError = undefined
    this.publish()
  }

  /** Save the staged configuration in one atomic settings mutation. */
  async save(): Promise<SettingsMutationReport> {
    const state = this.project()
    if (state.invalid) {
      this.saveError = 'invalid'
      this.publish()
      return { result: 'failed', message: 'invalid fields' }
    }
    const ops = this.buildOps(state.models)
    if (ops.length === 0) {
      this.drafts = {}
      this.saveError = undefined
      this.publish()
      return { result: 'accepted' }
    }
    this.saving = true
    this.saveError = undefined
    this.publish()
    let report: SettingsMutationReport
    try {
      if (typeof this.scope.mutate === 'function') {
        report = await this.scope.mutate(ops, this.scope.getSnapshot().revision)
      } else {
        for (const op of ops) {
          if (op.op === 'set') await this.scope.set(String(op.path[0]), op.value)
          else await this.scope.unset(String(op.path[0]))
        }
        report = { result: 'accepted' }
      }
    } catch (error: unknown) {
      report = { result: 'failed', message: readableErrorText(error) }
    }
    if (this.disposed) return report
    this.saving = false
    if (report.result === 'accepted') {
      this.drafts = {}
      this.saveError = undefined
      this.savedCount += 1
      if (this.currentMode() === 'subscription') this.quota = { loading: false }
      void this.refreshCredentials()
      void this.refreshCatalog()
      void this.refreshQuota()
    } else if (report.result === 'conflict') {
      this.saveError = 'conflict'
      this.scopeRefresh()
    } else if (report.result !== 'cancelled') {
      this.saveError = report.message ?? 'failed'
    }
    this.publish()
    return report
  }

  /** Store a new API key through the credentials seam. */
  async setApiKey(value: string): Promise<{ ok: boolean; message?: string }> {
    const key = value.trim()
    if (!isValidKey(key)) return { ok: false, message: 'format' }
    try {
      const result = await this.api.credentials.set(this.apiKeyRef(), key)
      if (!result.ok) return { ok: false, message: result.error?.message ?? 'credential write failed' }
      this.quota = { loading: false }
      this.probeState = { status: 'idle' }
      this.publish()
      await this.refreshCredentials()
      void this.refreshCatalog()
      if (this.storedMode() === 'api' && this.currentMode() === 'api') void this.refreshQuota()
      return { ok: true }
    } catch (error: unknown) {
      return { ok: false, message: readableErrorText(error) }
    }
  }

  /** Remove the stored API key. */
  async clearApiKey(): Promise<{ ok: boolean; message?: string }> {
    try {
      const result = await this.api.credentials.unset(this.apiKeyRef())
      if (!result.ok) return { ok: false, message: result.error?.message ?? 'credential removal failed' }
      this.quota = { loading: false }
      this.probeState = { status: 'idle' }
      this.publish()
      await this.refreshCredentials()
      void this.refreshCatalog()
      return { ok: true }
    } catch (error: unknown) {
      return { ok: false, message: readableErrorText(error) }
    }
  }

  private scopeRefresh(): void {
    const scope = this.scope as SettingsScope<Record<string, unknown>> & { refresh?: () => void }
    if (typeof scope.refresh === 'function') scope.refresh()
    else if (typeof scope.mutate === 'function') {
      // No refresh handle: nothing else can re-read the document.
    }
  }

  private stored(): StoredConfig {
    return storedOf(this.scope.getSnapshot().value)
  }

  private storedMode(): CoralMode {
    const stored = this.stored().mode
    return isCoralMode(stored) ? stored : DEFAULT_MODE
  }

  private currentMode(): CoralMode {
    const draft = this.drafts.mode
    if (isCoralMode(draft)) return draft
    return this.storedMode()
  }

  private apiKeyRef(): string {
    const stored = this.stored()
    return typeof stored.apiKeyEnv === 'string' && stored.apiKeyEnv.trim() !== ''
      ? stored.apiKeyEnv.trim()
      : DEFAULT_API_KEY_ENV
  }

  private effectiveVisibility(): Record<string, boolean> {
    const stored = this.stored()
    const out: Record<string, boolean> = {}
    for (const model of this.catalog) {
      const explicit = stored.modelVisibility?.[model.id]
      out[model.id] = explicit !== undefined
        ? explicit
        : (stored.visibleModels === undefined || stored.visibleModels.length === 0
            ? true
            : stored.visibleModels.includes(model.id))
    }
    return out
  }

  private publish(): void {
    if (this.disposed) return
    this.store.set(this.project())
  }

  private project(): PageState {
    const snapshot = this.scope.getSnapshot()
    const stored = storedOf(snapshot.value)
    const drafts = this.drafts

    const apiBaseText = drafts.apiBase ?? (typeof stored.apiBase === 'string' ? stored.apiBase : '')
    const apiBaseDirty = drafts.apiBase !== undefined && drafts.apiBase.trim() !== (stored.apiBase ?? '')

    const contextText = drafts.contextWindow
      ?? (isValidContextWindow(stored.contextWindow) ? String(stored.contextWindow) : '')
    const contextCheck = validateNumber(contextText, CONTEXT_WINDOW_MIN, CONTEXT_WINDOW_MAX, true)
    const contextDirty = drafts.contextWindow !== undefined && contextCheck.value !== stored.contextWindow
      && !(drafts.contextWindow.trim() === '' && stored.contextWindow === undefined)

    const maxText = drafts.maxOutputTokens
      ?? (isValidMaxOutputTokens(stored.maxOutputTokens) ? String(stored.maxOutputTokens) : '')
    const maxCheck = validateNumber(maxText, OMIT_OUTPUT_TOKENS, MAX_OUTPUT_TOKEN_LIMIT, true)
    const maxDirty = drafts.maxOutputTokens !== undefined && maxCheck.value !== stored.maxOutputTokens
      && !(drafts.maxOutputTokens.trim() === '' && stored.maxOutputTokens === undefined)

    const storedPromptCache = stored.promptCacheKey !== false
    const promptCacheKey = drafts.promptCacheKey ?? storedPromptCache
    const promptCacheKeyDirty = drafts.promptCacheKey !== undefined && drafts.promptCacheKey !== storedPromptCache

    const storedMode: CoralMode = isCoralMode(stored.mode) ? stored.mode : DEFAULT_MODE
    const mode = isCoralMode(drafts.mode) ? drafts.mode : storedMode
    const modeDirty = drafts.mode !== undefined && drafts.mode !== storedMode

    const maxConcurrencyText = drafts.maxConcurrency
      ?? (isValidConcurrencyValue(stored.maxConcurrency) ? String(stored.maxConcurrency) : '')
    const maxConcurrencyCheck = validateNumber(maxConcurrencyText, 1, MAX_CONCURRENCY_LIMIT, true)
    const maxConcurrencyDirty = drafts.maxConcurrency !== undefined
      && maxConcurrencyCheck.value !== stored.maxConcurrency
      && !(drafts.maxConcurrency.trim() === '' && stored.maxConcurrency === undefined)

    const storedVisibility = this.effectiveVisibility()
    const storedNames = stored.modelNames ?? {}
    const storedOverrides = stored.contextWindowOverrides ?? {}
    const models: ModelRowState[] = this.catalog.map((model) => {
      const visible = drafts.visibility?.[model.id] ?? (drafts.showAll ? true : storedVisibility[model.id] ?? true)
      const nameDraft = drafts.names?.[model.id] ?? storedNames[model.id] ?? ''
      const contextDraft = drafts.contextOverrides?.[model.id]
        ?? (storedOverrides[model.id] === undefined ? '' : String(storedOverrides[model.id]))
      const contextCheck = validateNumber(contextDraft, CONTEXT_WINDOW_MIN, CONTEXT_WINDOW_MAX, true)
      return {
        id: model.id,
        name: model.name,
        tier: model.tier,
        contextWindow: model.contextWindow,
        ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
        inputModalities: [...model.inputModalities],
        ...(model.pricing === undefined ? {} : { pricing: model.pricing }),
        ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
        visible,
        nameDraft,
        contextDraft,
        ...(contextCheck.invalid === undefined ? {} : { contextInvalid: contextCheck.invalid }),
      }
    })

    const modelsDirty = (drafts.showAll === true && !!stored.visibleModels?.length) || models.some((model) => {
      if (model.visible !== storedVisibility[model.id]) return true
      if (drafts.names !== undefined && (drafts.names[model.id] ?? '') !== (storedNames[model.id] ?? '')) return true
      if (drafts.contextOverrides !== undefined) {
        const draft = drafts.contextOverrides[model.id] ?? ''
        const storedText = storedOverrides[model.id] === undefined ? '' : String(storedOverrides[model.id])
        if (draft.trim() !== storedText) return true
      }
      return false
    })

    const apiBaseInvalid = !isValidApiBaseDraft(apiBaseText)
    const invalid = apiBaseInvalid
      || contextCheck.invalid !== undefined
      || maxCheck.invalid !== undefined
      || maxConcurrencyCheck.invalid !== undefined
      || models.some(model => model.contextInvalid !== undefined)

    return {
      status: snapshot.status,
      available: snapshot.status === 'ready' && snapshot.value !== undefined,
      writable: snapshot.writable === true,
      ...(snapshot.revision === undefined ? {} : { revision: snapshot.revision }),
      apiKeyEnv: this.apiKeyRef(),
      apiKeyConfigured: this.credential.configured,
      apiKeyKnown: this.credential.known,
      apiKeyWritable: this.credential.writable,
      ...(this.credential.preview === undefined ? {} : { apiKeyPreview: this.credential.preview }),
      apiBase: {
        text: apiBaseText,
        dirty: apiBaseDirty,
        ...(apiBaseInvalid ? { invalid: 'format' as const } : {}),
      },
      contextWindow: {
        text: contextText,
        dirty: contextDirty,
        ...(contextCheck.invalid === undefined ? {} : { invalid: contextCheck.invalid }),
      },
      maxOutputTokens: {
        text: maxText,
        dirty: maxDirty,
        ...(maxCheck.invalid === undefined ? {} : { invalid: maxCheck.invalid }),
      },
      promptCacheKey,
      promptCacheKeyDirty,
      mode,
      modeDirty,
      maxConcurrency: {
        text: maxConcurrencyText,
        dirty: maxConcurrencyDirty,
        ...(maxConcurrencyCheck.invalid === undefined ? {} : { invalid: maxConcurrencyCheck.invalid }),
      },
      models,
      catalogLoading: this.catalogLoading,
      ...(this.catalogError === undefined ? {} : { catalogError: this.catalogError }),
      dirty: apiBaseDirty || contextDirty || maxDirty || promptCacheKeyDirty || modeDirty || maxConcurrencyDirty || modelsDirty,
      invalid,
      saving: this.saving,
      ...(this.saveError === undefined ? {} : { saveError: this.saveError }),
      savedCount: this.savedCount,
      quota: this.quota,
      probe: this.probeState,
    }
  }

  private buildOps(models: ModelRowState[]): SettingsPathOp[] {
    const stored = this.stored()
    const drafts = this.drafts
    const ops: SettingsPathOp[] = []
    if (drafts.apiBase !== undefined) {
      const text = drafts.apiBase.trim()
      if (text === '') {
        if (stored.apiBase !== undefined) ops.push({ op: 'unset', path: ['apiBase'] })
      } else if (text !== stored.apiBase) {
        ops.push({ op: 'set', path: ['apiBase'], value: text })
      }
    }
    if (drafts.contextWindow !== undefined) {
      const check = validateNumber(drafts.contextWindow, CONTEXT_WINDOW_MIN, CONTEXT_WINDOW_MAX, true)
      if (check.value === undefined) {
        if (stored.contextWindow !== undefined) ops.push({ op: 'unset', path: ['contextWindow'] })
      } else if (check.value !== stored.contextWindow) {
        ops.push({ op: 'set', path: ['contextWindow'], value: check.value })
      }
    }
    if (drafts.maxOutputTokens !== undefined) {
      const check = validateNumber(drafts.maxOutputTokens, OMIT_OUTPUT_TOKENS, MAX_OUTPUT_TOKEN_LIMIT, true)
      if (check.value === undefined) {
        if (stored.maxOutputTokens !== undefined) ops.push({ op: 'unset', path: ['maxOutputTokens'] })
      } else if (check.value !== stored.maxOutputTokens) {
        ops.push({ op: 'set', path: ['maxOutputTokens'], value: check.value })
      }
    }
    if (drafts.promptCacheKey !== undefined && drafts.promptCacheKey !== (stored.promptCacheKey !== false)) {
      ops.push({ op: 'set', path: ['promptCacheKey'], value: drafts.promptCacheKey })
    }
    if (drafts.mode !== undefined && drafts.mode !== (isCoralMode(stored.mode) ? stored.mode : DEFAULT_MODE)) {
      ops.push({ op: 'set', path: ['mode'], value: drafts.mode })
    }
    if (drafts.maxConcurrency !== undefined) {
      const check = validateNumber(drafts.maxConcurrency, 1, MAX_CONCURRENCY_LIMIT, true)
      if (check.value === undefined) {
        if (stored.maxConcurrency !== undefined) ops.push({ op: 'unset', path: ['maxConcurrency'] })
      } else if (check.value !== stored.maxConcurrency) {
        ops.push({ op: 'set', path: ['maxConcurrency'], value: check.value })
      }
    }
    if (drafts.visibility !== undefined) {
      const storedVisibility = this.effectiveVisibility()
      const next: Record<string, boolean> = {}
      for (const model of models) next[model.id] = model.visible
      const changed = !sameMap(next, storedVisibility)
      if ((drafts.showAll || (changed && Object.values(next).every(Boolean))) && stored.visibleModels?.length) {
        ops.push({ op: 'unset', path: ['visibleModels'] })
      }
      if (changed) {
        ops.push({ op: 'set', path: ['modelVisibility'], value: next })
      }
    }
    if (drafts.names !== undefined) {
      const storedNames = stored.modelNames ?? {}
      const next: Record<string, string> = {}
      for (const [id, text] of Object.entries(drafts.names)) {
        if (text.trim() !== '') next[id] = text.trim()
      }
      if (!sameMap(next, storedNames)) {
        if (Object.keys(next).length === 0) ops.push({ op: 'unset', path: ['modelNames'] })
        else ops.push({ op: 'set', path: ['modelNames'], value: next })
      }
    }
    if (drafts.contextOverrides !== undefined) {
      const storedOverrides = stored.contextWindowOverrides ?? {}
      const next: Record<string, number> = {}
      for (const [id, text] of Object.entries(drafts.contextOverrides)) {
        const check = validateNumber(text, CONTEXT_WINDOW_MIN, CONTEXT_WINDOW_MAX, true)
        if (check.value !== undefined) next[id] = check.value
      }
      if (!sameMap(next, storedOverrides)) {
        if (Object.keys(next).length === 0) ops.push({ op: 'unset', path: ['contextWindowOverrides'] })
        else ops.push({ op: 'set', path: ['contextWindowOverrides'], value: next })
      }
    }
    return ops
  }
}
