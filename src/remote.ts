/**
 * Host half of the CoralBricks Remotes (`coralbricks/models`,
 * `coralbricks/quota`, `coralbricks/probe`).
 *
 * The settings page needs facts the browser cannot fetch for itself — it never
 * holds the API key — so this module exposes them through the Typert Gateway.
 * Every endpoint takes an optional account selector, so a multi-account setup
 * can read each account's catalog, balance and connectivity. The whole wiring
 * rides an optional `ctx.inject(['typert'], ...)` fiber: a profile without the
 * web stack simply never activates it.
 *
 * @module dsh-coralbricks-provider/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { CatalogIdentity, ModelCatalog } from './catalog.ts'
import type { ResolvedOptions } from './config.ts'
import type { CoralAccount } from './accounts.ts'
import { effectiveModelName, modelIsVisible } from './models.ts'
import type { CoralQuota } from './quota.ts'
import {
  MODELS_DESCRIPTOR,
  PROBE_DESCRIPTOR,
  QUOTA_DESCRIPTOR,
  REMOTE_CONTRIBUTION,
  REMOTE_PACKAGE,
  type CoralCatalog,
  type CoralProbeWire,
  type CoralQuotaWire,
} from './wire.ts'

/** Everything the Remote service needs beyond its Cordis context. */
export interface CoralRemoteDeps {
  /** Resolve one account by id; `undefined` selects the default account. */
  accountFor: (accountId: string | undefined) => CoralAccount | undefined
  /** The shared catalog source. */
  catalog: ModelCatalog
  options: () => ResolvedOptions
  /** One account's remaining prepaid balance. */
  quotaFor: (account: CoralAccount) => Promise<CoralQuota>
  /** One live connectivity probe of one account's gateway. */
  probeFor: (account: CoralAccount) => Promise<CoralProbeWire>
}

interface TypertContributionRegistry {
  register(contribution: {
    package: string
    face: 'host'
    schemas: unknown[]
    model: { services: unknown[]; events: unknown[]; objects: unknown[] }
    invocations: unknown[]
  }): () => void | Promise<void>
}

/** The Remote receiver the Gateway resolves by key (`coralbricksUsage`). */
export class CoralBricksRemoteService extends TypertRemoteService {
  private readonly deps: CoralRemoteDeps

  constructor(ctx: Context, deps: CoralRemoteDeps) {
    super(ctx, 'coralbricksUsage', { namespace: 'coralbricks' })
    this.deps = deps
  }

  private requireAccount(accountId: string | undefined): CoralAccount {
    const account = this.deps.accountFor(accountId)
    if (account === undefined) {
      throw new Error(`unknown CoralBricks account ${JSON.stringify(accountId ?? '')}`)
    }
    return account
  }

  private identityFor(account: CoralAccount): CatalogIdentity {
    return {
      ...(account.apiBaseOverride === undefined ? {} : { apiBase: account.apiBaseOverride }),
      ...(account.apiKey === undefined ? {} : { apiKey: account.apiKey }),
    }
  }

  /** One account's full catalog for the settings page's model editors. */
  async models(accountId?: string): Promise<CoralCatalog> {
    const account = this.requireAccount(accountId)
    const options = this.deps.options()
    const models = await this.deps.catalog.list(undefined, this.identityFor(account))
    return {
      models: models.map(model => ({
        id: model.id,
        name: effectiveModelName(model, options.modelNames),
        tier: model.tier,
        contextWindow: model.contextWindow,
        ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
        inputModalities: [...model.inputModalities],
        ...(model.pricing === undefined ? {} : { pricing: model.pricing }),
        ...(model.reasoning === undefined ? {} : { reasoning: [...model.reasoning.efforts] }),
        visible: modelIsVisible(model, options.modelVisibility, options.visibleModels),
      })),
    }
  }

  /** One account's remaining prepaid balance (API-mode accounts only). */
  async quota(accountId?: string): Promise<CoralQuotaWire> {
    const account = this.requireAccount(accountId)
    if (account.mode === 'subscription') {
      throw new Error('CoralBricks subscription mode has no prepaid balance')
    }
    const quota = await this.deps.quotaFor(account)
    return {
      currency: quota.currency,
      balance: quota.balance,
      ...(quota.balanceCents === undefined ? {} : { balanceCents: quota.balanceCents }),
      ...(quota.pendingChargeCents === undefined ? {} : { pendingChargeCents: quota.pendingChargeCents }),
      fetchedAt: quota.fetchedAt,
    }
  }

  /** One live connectivity probe of one account's configured gateway. */
  async probe(accountId?: string): Promise<CoralProbeWire> {
    return this.deps.probeFor(this.requireAccount(accountId))
  }
}

/** Provide the Remote service and register its descriptors. */
export function applyCoralRemote(ctx: Context, deps: CoralRemoteDeps): void {
  ctx.inject(['typert'], (remoteCtx) => {
    new CoralBricksRemoteService(remoteCtx, deps)
    const registry = remoteCtx.typert as unknown as TypertContributionRegistry
    const unregister = registry.register({
      package: REMOTE_PACKAGE,
      face: 'host',
      schemas: [],
      model: { services: [], events: [], objects: [] },
      invocations: [MODELS_DESCRIPTOR, QUOTA_DESCRIPTOR, PROBE_DESCRIPTOR],
    })
    remoteCtx.effect(() => () => void unregister(), 'dsh-coralbricks-provider: remote')
  })
}

export { REMOTE_CONTRIBUTION }
