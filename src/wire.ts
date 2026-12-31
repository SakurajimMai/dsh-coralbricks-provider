/**
 * Wire contracts shared by the Host and the browser client: the model catalog
 * (`coralbricks/models`), the prepaid balance (`coralbricks/quota`) and the
 * connectivity probe (`coralbricks/probe`).
 *
 * The browser never holds the API key, so every fact is produced Host-side:
 * the Host registers strict invocation descriptors against the
 * `coralbricksUsage` Cordis service, and the browser mounts the matching
 * contribution on `ctx.remote`. This module is dependency-free (type-only
 * imports) because the client bundle inlines it.
 *
 * @module dsh-coralbricks-provider/wire
 */

import type { InvocationDescriptor, InvocationParameterDescriptor, TypertRemoteContribution, TypertSchema } from '@deepseek-ai/dsh-typert-protocol'

/** npm package identity every contribution and descriptor claims. */
export const REMOTE_PACKAGE = 'dsh-coralbricks-provider'

/** Cordis service key the Gateway resolves every CoralBricks Remote from. */
export const REMOTE_SERVICE = 'coralbricksUsage'

/** Wire namespace all CoralBricks endpoints share. */
export const REMOTE_NAMESPACE = 'coralbricks'

/** One catalog entry the settings page's model editors offer. */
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

/** Model-catalog Remote result. */
export interface CoralCatalog {
  models: CatalogModelOption[]
}

/** Prepaid balance Remote result. */
export interface CoralQuotaWire {
  currency: string
  balance: number
  balanceCents?: number
  pendingChargeCents?: number
  fetchedAt: number
}

/** Connectivity probe Remote result. */
export interface CoralProbeWire {
  ok: boolean
  status?: number
  error?: string
}

/** Strict result codec for the optional `account` wire parameter. */
export const accountSchema: TypertSchema<string | undefined> = {
  parse(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') throw new TypeError('coralbricks account must be a string')
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
  },
}

/** The optional account selector shared by the per-account endpoints. */
const ACCOUNT_PARAMETER: InvocationParameterDescriptor = {
  name: 'account',
  description: 'Account id; omit for the default account.',
  wire: 'account',
  source: 'json',
  codec: {
    mode: 'strict',
    typeSymbol: `${REMOTE_PACKAGE}#AccountId`,
    create: () => accountSchema,
  },
  acceptsUndefined: true,
}

/** Canonical `<namespace>/<method>` endpoint of the model-catalog Remote. */
export const MODELS_ENDPOINT = 'coralbricks/models'
/** Canonical `<namespace>/<method>` endpoint of the quota Remote. */
export const QUOTA_ENDPOINT = 'coralbricks/quota'
/** Canonical `<namespace>/<method>` endpoint of the probe Remote. */
export const PROBE_ENDPOINT = 'coralbricks/probe'

function reject(prefix: string, field: string): never {
  throw new TypeError(`${prefix} invalid ${field}`)
}

function record(value: unknown, field: string, prefix: string): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : reject(prefix, field)
}

function stringField(source: Record<string, unknown>, key: string, prefix: string): string {
  return typeof source[key] === 'string' ? source[key] as string : reject(prefix, key)
}

function numberField(source: Record<string, unknown>, key: string, prefix: string): number {
  const value = source[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : reject(prefix, key)
}

function parseCatalogModel(value: unknown): CatalogModelOption {
  const prefix = 'coralbricks/models result:'
  const source = record(value, 'model', prefix)
  const model: CatalogModelOption = {
    id: stringField(source, 'id', prefix),
    name: stringField(source, 'name', prefix),
    tier: stringField(source, 'tier', prefix),
    contextWindow: numberField(source, 'contextWindow', prefix),
    inputModalities: Array.isArray(source.inputModalities)
      ? source.inputModalities.filter((item): item is string => typeof item === 'string')
      : reject(prefix, 'inputModalities'),
    visible: typeof source.visible === 'boolean' ? source.visible : reject(prefix, 'visible'),
  }
  if (source.maxOutputTokens !== undefined) {
    model.maxOutputTokens = numberField(source, 'maxOutputTokens', prefix)
  }
  if (source.pricing !== undefined) {
    const pricing = record(source.pricing, 'pricing', prefix)
    model.pricing = {
      inputPerM: numberField(pricing, 'inputPerM', prefix),
      cacheReadPerM: numberField(pricing, 'cacheReadPerM', prefix),
      outputPerM: numberField(pricing, 'outputPerM', prefix),
    }
  }
  if (source.reasoning !== undefined) {
    if (!Array.isArray(source.reasoning)) reject(prefix, 'reasoning')
    model.reasoning = (source.reasoning as unknown[]).filter((item): item is string => typeof item === 'string')
  }
  return model
}

/** Strict result codec for the model-catalog Remote. */
export const modelsSchema: TypertSchema<CoralCatalog> = {
  parse(value: unknown): CoralCatalog {
    const prefix = 'coralbricks/models result:'
    const source = record(value, 'result', prefix)
    if (!Array.isArray(source.models)) reject(prefix, 'models')
    return { models: (source.models as unknown[]).map(parseCatalogModel) }
  },
}

/** Strict result codec for the quota Remote. */
export const quotaSchema: TypertSchema<CoralQuotaWire> = {
  parse(value: unknown): CoralQuotaWire {
    const prefix = 'coralbricks/quota result:'
    const source = record(value, 'result', prefix)
    const result: CoralQuotaWire = {
      currency: stringField(source, 'currency', prefix),
      balance: numberField(source, 'balance', prefix),
      fetchedAt: numberField(source, 'fetchedAt', prefix),
    }
    if (source.balanceCents !== undefined) result.balanceCents = numberField(source, 'balanceCents', prefix)
    if (source.pendingChargeCents !== undefined) result.pendingChargeCents = numberField(source, 'pendingChargeCents', prefix)
    return result
  },
}

/** Strict result codec for the probe Remote. */
export const probeSchema: TypertSchema<CoralProbeWire> = {
  parse(value: unknown): CoralProbeWire {
    const prefix = 'coralbricks/probe result:'
    const source = record(value, 'result', prefix)
    const result: CoralProbeWire = {
      ok: typeof source.ok === 'boolean' ? source.ok : reject(prefix, 'ok'),
    }
    if (source.status !== undefined) result.status = numberField(source, 'status', prefix)
    if (source.error !== undefined) result.error = stringField(source, 'error', prefix)
    return result
  },
}

function makeDescriptor<Output>(
  endpoint: string,
  method: string,
  typeSymbol: string,
  schema: TypertSchema<Output>,
  parameters: readonly InvocationParameterDescriptor[] = [],
): InvocationDescriptor {
  return {
    id: `${REMOTE_PACKAGE}#${endpoint}`,
    service: REMOTE_SERVICE,
    namespace: REMOTE_NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters: [...parameters],
    result: {
      mode: 'strict',
      typeSymbol,
      create: () => schema,
    },
  }
}

/** Model-catalog invocation descriptor (optional account selector). */
export const MODELS_DESCRIPTOR = makeDescriptor(
  MODELS_ENDPOINT, 'models', `${REMOTE_PACKAGE}#CoralCatalog`, modelsSchema, [ACCOUNT_PARAMETER],
)
/** Quota invocation descriptor (optional account selector). */
export const QUOTA_DESCRIPTOR = makeDescriptor(
  QUOTA_ENDPOINT, 'quota', `${REMOTE_PACKAGE}#CoralQuotaWire`, quotaSchema, [ACCOUNT_PARAMETER],
)
/** Probe invocation descriptor (optional account selector). */
export const PROBE_DESCRIPTOR = makeDescriptor(
  PROBE_ENDPOINT, 'probe', `${REMOTE_PACKAGE}#CoralProbeWire`, probeSchema, [ACCOUNT_PARAMETER],
)

/** Client-face contribution mounted on `ctx.remote`. */
export const REMOTE_CONTRIBUTION: TypertRemoteContribution = {
  package: REMOTE_PACKAGE,
  descriptors: [MODELS_DESCRIPTOR, QUOTA_DESCRIPTOR, PROBE_DESCRIPTOR],
}
