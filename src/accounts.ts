/**
 * Multi-account resolution for `llm-coralbricks`.
 *
 * One CoralBricks account is one key plus its plan identity. Accounts are
 * configured in the `accounts` dict (extra accounts) while the top-level
 * flat fields keep configuring the default account, so existing single-key
 * compositions keep working unchanged. Each account becomes one provider
 * route: `coralbricks` for the default, `coralbricks-<id>` for the rest —
 * which is what splits "Personal Unlimited" and "Coding Agent Plan" models
 * into separately selectable, separately billed groups in the picker.
 *
 * @module dsh-coralbricks-provider/accounts
 */

import { DEFAULT_API_KEY_ENV, DEFAULT_MODE, type CoralMode } from './limits.ts'

export type { CoralMode }

/** The default account's id: the top-level flat config fields. */
export const DEFAULT_ACCOUNT_ID = 'default'

/** The provider route serving the default account. */
export const DEFAULT_ROUTE = 'coralbricks'

/** Safety bound on configured accounts (default + extras). */
export const MAX_ACCOUNTS = 16

/** Account id shape: short slug safe for route ids, settings paths and env names. */
export const ACCOUNT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,31})?$/i

/** One raw account entry as stored in `Config.accounts`. */
export interface AccountConfig {
  /** Display label, e.g. `Personal Unlimited` or `Coding Agent Plan`. */
  label?: string
  /** Literal API key override (composition config only). */
  apiKey?: string
  /** Credential reference (environment-variable name). */
  apiKeyEnv?: string
  /** Per-account API base override; unset follows the global `apiBase`. */
  apiBase?: string
  /** Billing mode of this account's key; defaults to `api`. */
  mode?: CoralMode
  /** Optional client-side concurrency cap for this account. */
  maxConcurrency?: number
}

/** One resolved account with everything request handling needs. */
export interface CoralAccount {
  /** Stable id: `default`, or the `accounts` dict key. */
  id: string
  /** Provider route this account serves. */
  route: string
  /** Optional display label (the plan name). */
  label?: string
  /** Literal key override (composition only). */
  apiKey?: string
  /** Credential reference the key resolves through. */
  apiKeyEnv: string
  /** API base override; undefined follows the global apiBase. */
  apiBaseOverride?: string
  mode: CoralMode
  maxConcurrency?: number
}

/** Whether a raw dict key is a usable account id. */
export function isValidAccountId(value: string): boolean {
  return ACCOUNT_ID_PATTERN.test(value)
}

/** The provider route serving one account id. */
export function routeForAccountId(id: string): string {
  return id === DEFAULT_ACCOUNT_ID ? DEFAULT_ROUTE : `${DEFAULT_ROUTE}-${id}`
}

/** The account id a provider route serves, or undefined for a foreign route. */
export function accountIdForRoute(route: string): string | undefined {
  if (route === DEFAULT_ROUTE) return DEFAULT_ACCOUNT_ID
  if (!route.startsWith(`${DEFAULT_ROUTE}-`)) return undefined
  const id = route.slice(DEFAULT_ROUTE.length + 1)
  return isValidAccountId(id) ? id : undefined
}

/** Default credential env name for an extra account without an explicit one. */
export function defaultAccountKeyEnv(id: string): string {
  const suffix = id.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase()
  return `${DEFAULT_API_KEY_ENV}_${suffix}`
}

function readLabel(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function readMode(value: unknown): CoralMode {
  return value === 'subscription' ? 'subscription' : value === 'api' ? 'api' : DEFAULT_MODE
}

function readKeyEnv(value: unknown, id: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  return id === DEFAULT_ACCOUNT_ID ? DEFAULT_API_KEY_ENV : defaultAccountKeyEnv(id)
}

function readConcurrency(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 64
    ? value
    : undefined
}

function readApiBase(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function readLiteralKey(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Sanitize one raw `accounts` entry; undefined drops it. */
export function normalizeAccountConfig(raw: unknown): AccountConfig | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const source = raw as Record<string, unknown>
  const entry: AccountConfig = {}
  const label = readLabel(source.label)
  if (label !== undefined) entry.label = label
  const apiKey = readLiteralKey(source.apiKey)
  if (apiKey !== undefined) entry.apiKey = apiKey
  if (typeof source.apiKeyEnv === 'string' && source.apiKeyEnv.trim() !== '') entry.apiKeyEnv = source.apiKeyEnv.trim()
  const apiBase = readApiBase(source.apiBase)
  if (apiBase !== undefined) entry.apiBase = apiBase
  entry.mode = readMode(source.mode)
  const maxConcurrency = readConcurrency(source.maxConcurrency)
  if (maxConcurrency !== undefined) entry.maxConcurrency = maxConcurrency
  return entry
}

/**
 * Resolve the full account list from raw config: the default account from the
 * top-level flat fields first, then every valid `accounts` entry in dict
 * order. Invalid entries are skipped rather than rejected so one bad row
 * cannot take the whole provider down.
 */
export function resolveAccounts(config: {
  label?: unknown
  apiKey?: unknown
  apiKeyEnv?: unknown
  accounts?: unknown
}): CoralAccount[] {
  const label = readLabel(config.label)
  const apiKey = readLiteralKey(config.apiKey)
  const maxConcurrency = readConcurrency((config as { maxConcurrency?: unknown }).maxConcurrency)
  const accounts: CoralAccount[] = [
    {
      id: DEFAULT_ACCOUNT_ID,
      route: DEFAULT_ROUTE,
      ...(label === undefined ? {} : { label }),
      ...(apiKey === undefined ? {} : { apiKey }),
      apiKeyEnv: readKeyEnv(config.apiKeyEnv, DEFAULT_ACCOUNT_ID),
      mode: readMode((config as { mode?: unknown }).mode),
      ...(maxConcurrency === undefined ? {} : { maxConcurrency }),
    },
  ]
  const raw = config.accounts
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return accounts
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (accounts.length >= MAX_ACCOUNTS) break
    if (!isValidAccountId(id)) continue
    const entry = normalizeAccountConfig(value)
    if (entry === undefined) continue
    const maxConcurrency = entry.maxConcurrency
    accounts.push({
      id,
      route: routeForAccountId(id),
      ...(entry.label === undefined ? {} : { label: entry.label }),
      ...(entry.apiKey === undefined ? {} : { apiKey: entry.apiKey }),
      apiKeyEnv: readKeyEnv(entry.apiKeyEnv, id),
      ...(entry.apiBase === undefined ? {} : { apiBaseOverride: entry.apiBase }),
      mode: entry.mode ?? DEFAULT_MODE,
      ...(maxConcurrency === undefined ? {} : { maxConcurrency }),
    })
  }
  return accounts
}

/** Find the account one provider route serves. */
export function accountForRoute(accounts: readonly CoralAccount[], route: string): CoralAccount | undefined {
  return accounts.find(account => account.route === route)
}

/** Whether two account lists serve the same route set with the same facts. */
export function sameRoutes(a: readonly CoralAccount[], b: readonly CoralAccount[]): boolean {
  if (a.length !== b.length) return false
  return a.every((account, index) => {
    const other = b[index]
    return other !== undefined
      && account.id === other.id
      && account.route === other.route
      && account.apiKeyEnv === other.apiKeyEnv
      && account.apiBaseOverride === other.apiBaseOverride
      && account.mode === other.mode
      && account.maxConcurrency === other.maxConcurrency
      && account.label === other.label
      && account.apiKey === other.apiKey
  })
}
