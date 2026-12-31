/**
 * Extra-accounts manager for the Coral Bricks settings page.
 *
 * The default account stays managed by the main form (the top-level flat
 * fields); this controller manages the `accounts` dict — one staged draft per
 * extra account, add/remove, per-account key writes through the credentials
 * seam, and per-account balance/probe. React-free like the main controller;
 * the page subscribes through a snapshot store.
 *
 * @module dsh-coralbricks-provider/client/accounts
 */

import { ACCOUNT_ID_PATTERN, defaultAccountKeyEnv, routeForAccountId } from '../accounts.ts'
import type { CoralMode } from '../limits.ts'
import { readableErrorText } from '../readable-error.ts'
import type {
  CredentialsApi,
  RemoteEnvelope,
  SettingsMutationReport,
  SettingsScope,
} from './settings-contract.ts'
import type { CoralProbeWire, CoralQuotaWire } from '../wire.ts'

export const CORAL_NS = 'llm-coralbricks'

/** One extra account's editable state in the manager. */
export interface AccountRowState {
  id: string
  route: string
  /** Stored plan label. */
  label: string
  labelDraft: string
  labelDirty: boolean
  mode: CoralMode
  modeDirty: boolean
  /** Stored credential reference (environment-variable name). */
  apiKeyEnv: string
  keyEnvDraft: string
  keyEnvDirty: boolean
  keyConfigured?: boolean
  keyWritable?: boolean
  keyPreview?: string
  /** Stored concurrency cap; blank follows the mode default. */
  maxConcurrency?: number
  concurrencyDraft: string
  concurrencyDirty: boolean
  quota: { loading: boolean; value?: CoralQuotaWire; error?: string }
  probe: { status: 'idle' | 'checking' | 'ok' | 'failed'; message?: string }
}

/** Add-account form state. */
export interface AccountAddForm {
  open: boolean
  id: string
  label: string
  mode: CoralMode
  invalidId: boolean
  duplicate: boolean
}

/** The accounts manager's full state face. */
export interface AccountsState {
  status: 'loading' | 'ready' | 'unavailable'
  writable: boolean
  accounts: AccountRowState[]
  add: AccountAddForm
  savingId?: string
  saveError?: { id: string; message: string }
  addError?: string
  savedCount: number
}

/** Remote and credential calls the manager needs. */
export interface CoralAccountsApi {
  credentials: CredentialsApi
  quota(accountId: string): Promise<RemoteEnvelope<CoralQuotaWire>>
  probe(accountId: string): Promise<RemoteEnvelope<CoralProbeWire>>
}

function storedAccounts(value: Record<string, unknown> | undefined): Record<string, Record<string, unknown>> {
  const raw = value?.accounts
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, Record<string, unknown>> = {}
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) out[id] = entry as Record<string, unknown>
  }
  return out
}

function isValidConcurrencyText(text: string): number | undefined {
  if (text.trim() === '') return undefined
  const parsed = Number(text.trim())
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 64 ? parsed : Number.NaN
}

function isValidKey(value: string): boolean {
  return value.length > 0 && /^[\x21-\x7E]+$/.test(value)
}

/** The extra-accounts manager controller. */
export class CoralAccountsController {
  private readonly scope: SettingsScope<Record<string, unknown>>
  private readonly api: CoralAccountsApi
  private readonly listeners = new Set<() => void>()
  private readonly drafts = new Map<string, {
    label?: string
    mode?: CoralMode
    apiKeyEnv?: string
    maxConcurrency?: string
  }>()
  private readonly credentialsState = new Map<string, { known: boolean; configured: boolean; writable: boolean; preview?: string }>()
  private readonly quotaState = new Map<string, { loading: boolean; value?: CoralQuotaWire; error?: string }>()
  private readonly probeStates = new Map<string, { status: 'idle' | 'checking' | 'ok' | 'failed'; message?: string }>()
  private addForm: AccountAddForm = { open: false, id: '', label: '', mode: 'subscription', invalidId: false, duplicate: false }
  private savingId: string | undefined
  private saveError: { id: string; message: string } | undefined
  private addError: string | undefined
  private savedCount = 0
  private disposed = false
  private snapshot: AccountsState
  private unsubscribeScope: (() => void) | undefined

  constructor(scope: SettingsScope<Record<string, unknown>>, api: CoralAccountsApi) {
    this.scope = scope
    this.api = api
    this.snapshot = this.project()
    this.unsubscribeScope = scope.subscribe(() => { this.publish() })
  }

  getSnapshot(): AccountsState {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribeScope?.()
    this.unsubscribeScope = undefined
  }

  /** Re-read the Host settings document and credential states. */
  refresh(): void {
    this.scopeRefresh()
    void this.refreshCredentials()
  }

  /** Stage one account field draft. */
  edit(id: string, field: 'label' | 'apiKeyEnv' | 'maxConcurrency', text: string): void {
    const draft = this.drafts.get(id) ?? {}
    this.drafts.set(id, { ...draft, [field]: text })
    this.publish()
  }

  /** Stage one account's billing mode. */
  editMode(id: string, mode: CoralMode): void {
    const draft = this.drafts.get(id) ?? {}
    this.drafts.set(id, { ...draft, mode })
    this.publish()
  }

  /** Discard every staged draft. */
  discard(): void {
    this.drafts.clear()
    this.saveError = undefined
    this.publish()
  }

  /** Open or close the add-account form. */
  openAdd(open: boolean): void {
    this.addForm = open
      ? { open, id: '', label: '', mode: 'subscription', invalidId: false, duplicate: false }
      : { ...this.addForm, open: false }
    this.addError = undefined
    this.publish()
  }

  /** Stage the add form. */
  editAdd(field: 'id' | 'label', text: string): void {
    if (field === 'id') {
      this.addForm = {
        ...this.addForm,
        id: text,
        invalidId: text.trim() !== '' && !ACCOUNT_ID_PATTERN.test(text.trim()),
        duplicate: this.storedAccounts()[text.trim()] !== undefined,
      }
    } else {
      this.addForm = { ...this.addForm, label: text }
    }
    this.publish()
  }

  /** Stage the add form's billing mode. */
  editAddMode(mode: CoralMode): void {
    this.addForm = { ...this.addForm, mode }
    this.publish()
  }

  /** Add one account with its defaults in one atomic write. */
  async add(): Promise<SettingsMutationReport> {
    const id = this.addForm.id.trim()
    if (id === '' || !ACCOUNT_ID_PATTERN.test(id)) {
      this.addError = 'invalid id'
      this.publish()
      return { result: 'failed', message: 'invalid id' }
    }
    if (this.storedAccounts()[id] !== undefined) {
      this.addError = 'duplicate id'
      this.publish()
      return { result: 'failed', message: 'duplicate id' }
    }
    const value: Record<string, unknown> = { mode: this.addForm.mode }
    if (this.addForm.label.trim() !== '') value.label = this.addForm.label.trim()
    const report = await this.write([this.setOp(['accounts', id], value)])
    if (report.result === 'accepted') {
      this.addForm = { open: false, id: '', label: '', mode: 'subscription', invalidId: false, duplicate: false }
      this.addError = undefined
      this.savedCount += 1
      void this.refreshCredentials()
    } else {
      this.addError = report.message ?? 'failed'
    }
    this.publish()
    return report
  }

  /** Remove one account's whole entry (the credential is left untouched). */
  async remove(id: string): Promise<SettingsMutationReport> {
    const report = await this.write([{ op: 'unset', path: ['accounts', id] }])
    if (report.result === 'accepted') {
      this.drafts.delete(id)
      this.credentialsState.delete(id)
      this.quotaState.delete(id)
      this.probeStates.delete(id)
      this.saveError = undefined
      this.savedCount += 1
    } else {
      this.saveError = { id, message: report.message ?? 'failed' }
    }
    this.publish()
    return report
  }

  /** Save one account's staged fields. */
  async save(id: string): Promise<SettingsMutationReport> {
    const draft = this.drafts.get(id)
    const stored = this.storedAccounts()[id] ?? {}
    if (draft === undefined) return { result: 'accepted' }
    const ops: Array<{ op: 'set' | 'unset'; path: readonly string[]; value?: unknown }> = []
    if (draft.label !== undefined && draft.label.trim() !== String(stored.label ?? '')) {
      ops.push(draft.label.trim() === ''
        ? { op: 'unset', path: ['accounts', id, 'label'] }
        : this.setOp(['accounts', id, 'label'], draft.label.trim()))
    }
    if (draft.mode !== undefined && draft.mode !== stored.mode) {
      ops.push(this.setOp(['accounts', id, 'mode'], draft.mode))
    }
    if (draft.apiKeyEnv !== undefined && draft.apiKeyEnv.trim() !== String(stored.apiKeyEnv ?? '')) {
      ops.push(draft.apiKeyEnv.trim() === ''
        ? { op: 'unset', path: ['accounts', id, 'apiKeyEnv'] }
        : this.setOp(['accounts', id, 'apiKeyEnv'], draft.apiKeyEnv.trim()))
    }
    if (draft.maxConcurrency !== undefined) {
      const parsed = isValidConcurrencyText(draft.maxConcurrency)
      const storedValue = typeof stored.maxConcurrency === 'number' ? stored.maxConcurrency : undefined
      if (Number.isNaN(parsed)) {
        this.saveError = { id, message: 'invalid' }
        this.publish()
        return { result: 'failed', message: 'invalid fields' }
      }
      if (parsed !== storedValue) {
        ops.push(parsed === undefined
          ? { op: 'unset', path: ['accounts', id, 'maxConcurrency'] }
          : this.setOp(['accounts', id, 'maxConcurrency'], parsed))
      }
    }
    if (ops.length === 0) {
      this.drafts.delete(id)
      this.publish()
      return { result: 'accepted' }
    }
    this.savingId = id
    this.saveError = undefined
    this.publish()
    const report = await this.write(ops, id)
    if (this.disposed) return report
    this.savingId = undefined
    if (report.result === 'accepted') {
      this.drafts.delete(id)
      this.saveError = undefined
      this.savedCount += 1
    } else if (report.result === 'conflict') {
      this.saveError = { id, message: 'conflict' }
      this.scopeRefresh()
    } else if (report.result !== 'cancelled') {
      this.saveError = { id, message: report.message ?? 'failed' }
    }
    this.publish()
    return report
  }

  /** Store one account's API key under its (stored) credential reference. */
  async setAccountKey(id: string, value: string): Promise<{ ok: boolean; message?: string }> {
    const key = value.trim()
    if (!isValidKey(key)) return { ok: false, message: 'format' }
    const ref = this.storedKeyRef(id)
    try {
      const result = await this.api.credentials.set(ref, key)
      if (!result.ok) return { ok: false, message: result.error?.message ?? 'credential write failed' }
      this.quotaState.set(id, { loading: false })
      this.probeStates.set(id, { status: 'idle' })
      this.publish()
      await this.refreshCredentials()
      return { ok: true }
    } catch (error: unknown) {
      return { ok: false, message: readableErrorText(error) }
    }
  }

  /** Clear one account's stored API key. */
  async clearAccountKey(id: string): Promise<{ ok: boolean; message?: string }> {
    const ref = this.storedKeyRef(id)
    try {
      const result = await this.api.credentials.unset(ref)
      if (!result.ok) return { ok: false, message: result.error?.message ?? 'credential write failed' }
      this.publish()
      await this.refreshCredentials()
      return { ok: true }
    } catch (error: unknown) {
      return { ok: false, message: readableErrorText(error) }
    }
  }

  /** Refresh one account's prepaid balance (API mode only). */
  async refreshQuota(id: string): Promise<void> {
    const state = this.quotaState.get(id)
    if (state?.loading === true) return
    const mode = this.rowMode(id)
    if (mode === 'subscription') {
      this.quotaState.set(id, { loading: false })
      this.publish()
      return
    }
    this.quotaState.set(id, { loading: true, ...(state?.value === undefined ? {} : { value: state.value }) })
    this.publish()
    try {
      const result = await this.api.quota(id)
      if (this.disposed) return
      this.quotaState.set(id, result.ok
        ? { loading: false, value: result.value }
        : { loading: false, ...(state?.value === undefined ? {} : { value: state.value }), error: result.error?.message ?? 'quota unavailable' })
    } catch (error: unknown) {
      if (this.disposed) return
      this.quotaState.set(id, { loading: false, error: readableErrorText(error) })
    }
    this.publish()
  }

  /** Run one live connectivity probe for one account. */
  async probe(id: string): Promise<void> {
    this.probeStates.set(id, { status: 'checking' })
    this.publish()
    try {
      const result = await this.api.probe(id)
      if (this.disposed) return
      this.probeStates.set(id, result.ok && result.value.ok
        ? { status: 'ok' }
        : {
          status: 'failed',
          message: result.ok
            ? (result.value.error ?? (result.value.status === undefined ? 'connection failed' : `HTTP ${result.value.status}`))
            : (result.error?.message ?? 'connection failed'),
        })
    } catch (error: unknown) {
      if (this.disposed) return
      this.probeStates.set(id, { status: 'failed', message: readableErrorText(error) })
    }
    this.publish()
  }

  private setOp(path: readonly string[], value: unknown) {
    return { op: 'set' as const, path, value }
  }

  private async write(ops: readonly { op: 'set' | 'unset'; path: readonly string[]; value?: unknown }[], id?: string): Promise<SettingsMutationReport> {
    try {
      if (typeof this.scope.mutate === 'function') {
        return await this.scope.mutate(ops, this.scope.getSnapshot().revision)
      }
      for (const op of ops) {
        if (op.op === 'set') {
          const [root, second, ...rest] = op.path
          if (root !== CORAL_NS || second === undefined) continue
          const section = this.storedAccounts()
          const target = rest.length === 0
            ? section
            : (section[second] ??= {})
          if (rest.length === 0) Object.assign(target, op.value as Record<string, unknown>)
          else {
            let cursor: Record<string, unknown> = target
            for (const key of rest.slice(0, -1)) {
              const child = cursor[key]
              if (typeof child !== 'object' || child === null) cursor[key] = {}
              cursor = cursor[key] as Record<string, unknown>
            }
            const last = rest.at(-1)!
            if (op.value === undefined) delete cursor[last]
            else cursor[last] = op.value
          }
          await this.scope.set('accounts', section)
        } else {
          await this.scope.unset(String(op.path[0]))
        }
      }
      return { result: 'accepted' }
    } catch (error: unknown) {
      return { result: 'failed', message: id === undefined ? readableErrorText(error) : readableErrorText(error) }
    }
  }

  private storedAccounts(): Record<string, Record<string, unknown>> {
    return storedAccounts(this.scope.getSnapshot().value)
  }

  private storedKeyRef(id: string): string {
    const stored = this.storedAccounts()[id] ?? {}
    return typeof stored.apiKeyEnv === 'string' && stored.apiKeyEnv.trim() !== ''
      ? stored.apiKeyEnv.trim()
      : defaultAccountKeyEnv(id)
  }

  private rowMode(id: string): CoralMode {
    const stored = this.storedAccounts()[id] ?? {}
    return stored.mode === 'subscription' ? 'subscription' : 'api'
  }

  /** Refresh every account's redacted credential state in one describe call. */
  async refreshCredentials(): Promise<void> {
    const accounts = this.storedAccounts()
    const refs = Object.keys(accounts).map(id => this.storedKeyRef(id))
    if (refs.length === 0) return
    try {
      const result = await this.api.credentials.describe(refs)
      if (this.disposed) return
      if (result.ok) {
        for (const id of Object.keys(accounts)) {
          const ref = this.storedKeyRef(id)
          const info = result.value[ref]
          this.credentialsState.set(id, {
            known: true,
            configured: info?.configured === true,
            writable: info?.writable === true,
            ...(info?.preview === undefined ? {} : { preview: info.preview }),
          })
        }
      } else {
        for (const id of Object.keys(accounts)) this.credentialsState.set(id, { known: false, configured: false, writable: false })
      }
    } catch {
      if (this.disposed) return
      for (const id of Object.keys(accounts)) this.credentialsState.set(id, { known: false, configured: false, writable: false })
    }
    this.publish()
  }

  private scopeRefresh(): void {
    // The scope mirrors the Host document on its own; re-projecting picks up
    // the newest stored accounts.
    this.publish()
  }

  private publish(): void {
    if (this.disposed) return
    this.snapshot = this.project()
    for (const listener of this.listeners) {
      try { listener() } catch (error: unknown) {
        console.error('[dsh-coralbricks-provider] accounts subscriber failed:', error)
      }
    }
  }

  private project(): AccountsState {
    const snapshot = this.scope.getSnapshot()
    const stored = this.storedAccounts()
    const accounts: AccountRowState[] = Object.entries(stored).map(([id, entry]) => {
      const draft = this.drafts.get(id) ?? {}
      const storedLabel = typeof entry.label === 'string' ? entry.label : ''
      const storedEnv = typeof entry.apiKeyEnv === 'string' ? entry.apiKeyEnv : ''
      const storedMode: CoralMode = entry.mode === 'subscription' ? 'subscription' : entry.mode === 'api' ? 'api' : 'api'
      const storedConcurrency = typeof entry.maxConcurrency === 'number' ? entry.maxConcurrency : undefined
      const concurrencyDraft = draft.maxConcurrency
        ?? (storedConcurrency === undefined ? '' : String(storedConcurrency))
      const credential = this.credentialsState.get(id)
      const labelDraft = draft.label ?? storedLabel
      const keyEnvDraft = draft.apiKeyEnv ?? storedEnv
      return {
        id,
        route: routeForAccountId(id),
        label: storedLabel,
        labelDraft,
        labelDirty: draft.label !== undefined && draft.label.trim() !== storedLabel,
        mode: draft.mode ?? storedMode,
        modeDirty: draft.mode !== undefined && draft.mode !== storedMode,
        apiKeyEnv: storedEnv,
        keyEnvDraft,
        keyEnvDirty: draft.apiKeyEnv !== undefined && draft.apiKeyEnv.trim() !== storedEnv,
        ...(credential === undefined
          ? {}
          : {
            keyConfigured: credential.configured,
            keyWritable: credential.writable,
            ...(credential.preview === undefined ? {} : { keyPreview: credential.preview }),
          }),
        ...(storedConcurrency === undefined ? {} : { maxConcurrency: storedConcurrency }),
        concurrencyDraft,
        concurrencyDirty: draft.maxConcurrency !== undefined && draft.maxConcurrency.trim() !== (storedConcurrency === undefined ? '' : String(storedConcurrency)),
        quota: this.quotaState.get(id) ?? { loading: false },
        probe: this.probeStates.get(id) ?? { status: 'idle' },
      }
    })
    return {
      status: snapshot.status,
      writable: snapshot.writable === true,
      accounts,
      add: { ...this.addForm },
      ...(this.savingId === undefined ? {} : { savingId: this.savingId }),
      ...(this.saveError === undefined ? {} : { saveError: { ...this.saveError } }),
      ...(this.addError === undefined ? {} : { addError: this.addError }),
      savedCount: this.savedCount,
    }
  }
}
