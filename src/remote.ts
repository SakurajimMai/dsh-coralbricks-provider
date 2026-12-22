/**
 * Host half of the CoralBricks Remotes (`coralbricks/models`,
 * `coralbricks/quota`, `coralbricks/probe`).
 *
 * The settings page needs facts the browser cannot fetch for itself — it never
 * holds the API key — so this module exposes them through the Typert Gateway.
 * The whole wiring rides an optional `ctx.inject(['typert'], ...)` fiber: a
 * profile without the web stack simply never activates it.
 *
 * @module dsh-coralbricks-provider/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ModelCatalog } from './catalog.ts'
import type { ResolvedOptions } from './config.ts'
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
  catalog: ModelCatalog
  options: () => ResolvedOptions
  quota: () => Promise<CoralQuota>
  probe: () => Promise<CoralProbeWire>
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

  /** The full catalog for the settings page's model editors. */
  async models(): Promise<CoralCatalog> {
    const models = await this.deps.catalog.list()
    const options = this.deps.options()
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

  /** The calling key's remaining prepaid balance (API mode only). */
  async quota(): Promise<CoralQuotaWire> {
    if (this.deps.options().mode === 'subscription') {
      throw new Error('CoralBricks subscription mode has no prepaid balance')
    }
    const quota = await this.deps.quota()
    return {
      currency: quota.currency,
      balance: quota.balance,
      ...(quota.balanceCents === undefined ? {} : { balanceCents: quota.balanceCents }),
      ...(quota.pendingChargeCents === undefined ? {} : { pendingChargeCents: quota.pendingChargeCents }),
      fetchedAt: quota.fetchedAt,
    }
  }

  /** One live connectivity probe of the configured gateway. */
  async probe(): Promise<CoralProbeWire> {
    return this.deps.probe()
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
