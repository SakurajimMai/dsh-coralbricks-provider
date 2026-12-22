/**
 * Types shared by the settings scope and the settings controller.
 * Trimmed from dsh-commandcode-provider's settings contract (MIT).
 *
 * @module dsh-coralbricks-provider/client/settings-contract
 */

/** One path-addressed form edit — the `SettingsPathOp` wire shape. */
export interface SettingsPathOp {
  op: 'set' | 'unset'
  path: readonly string[]
  value?: unknown
}

/** Outcome of one settings write. */
export type SettingsMutationResult = 'accepted' | 'conflict' | 'failed' | 'cancelled'

/** The confirmation plus the Host diagnostic, when there is one. */
export interface SettingsMutationReport {
  result: SettingsMutationResult
  message?: string
}

/** The settings-scope snapshot fields consumed by the controller. */
export interface SettingsScopeSnapshot<T> {
  status: 'loading' | 'ready' | 'unavailable'
  value: T | undefined
  base: unknown
  user: unknown
  revision: number | undefined
  writable: boolean
  mode: 'host'
}

/** Current settings-scope service face used without importing a browser plugin value. */
export interface SettingsScope<T> {
  getSnapshot(): SettingsScopeSnapshot<T>
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<void>
  unset(field: string): Promise<void>
  mutate?(ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<SettingsMutationReport>
}

/** Result envelope returned by one current Typert Remote call. */
export type RemoteEnvelope<T> = {
  ok: true
  value: T
} | {
  ok: false
  error?: { message?: string; code?: string } | undefined
}

/** Credential facts returned without exposing the credential value. */
export interface CredentialInfo {
  configured: boolean
  writable: boolean
  preview?: string
}

/** The narrow slice of the credentials wire face this controller needs. */
export interface CredentialsApi {
  describe(refs: string[]): Promise<RemoteEnvelope<Record<string, CredentialInfo>>>
  set(ref: string, value: string): Promise<RemoteEnvelope<void>>
  unset(ref: string): Promise<RemoteEnvelope<void>>
}

/** One selectable catalog model in the settings page's editors. */
export interface CatalogModelOption {
  id: string
  name: string
  tier: string
  contextWindow: number
  maxOutputTokens?: number
  inputModalities: string[]
  pricing?: { inputPerM: number; cacheReadPerM: number; outputPerM: number }
  reasoning?: string[]
  visible: boolean
}
