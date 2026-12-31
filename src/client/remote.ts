/**
 * Client half of the CoralBricks Remotes: mounts the contribution on
 * `ctx.remote` and exposes envelope-returning callers for the settings
 * controller. Modeled after dsh-commandcode-provider's provider-remote (MIT).
 *
 * @module dsh-coralbricks-provider/client/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { REMOTE_CONTRIBUTION, type CoralCatalog, type CoralProbeWire, type CoralQuotaWire } from '../wire.ts'
import type { RemoteEnvelope } from './settings-contract.ts'
import { readableErrorText } from '../readable-error.ts'
import { injectRemoteNamespace } from './remote-namespace.ts'

/** Envelope-returning Remote callers for the settings controller. */
export interface CoralRemote {
  models(accountId?: string): Promise<RemoteEnvelope<CoralCatalog>>
  quota(accountId?: string): Promise<RemoteEnvelope<CoralQuotaWire>>
  probe(accountId?: string): Promise<RemoteEnvelope<CoralProbeWire>>
  readonly mounted: boolean
}

interface CoralNamespace {
  models?: () => Promise<RemoteEnvelope<CoralCatalog>>
  quota?: () => Promise<RemoteEnvelope<CoralQuotaWire>>
  probe?: () => Promise<RemoteEnvelope<CoralProbeWire>>
}

/** Mount the Remote contribution and return the callers. */
export function mountCoralRemote(
  ctx: Context,
  on: { connected(): void; disconnected(): void },
): CoralRemote {
  let generation = 0
  let namespace: CoralNamespace | undefined
  let mountError: string | undefined
  const contribution: TypertRemoteContribution = {
    package: REMOTE_CONTRIBUTION.package,
    descriptors: [...REMOTE_CONTRIBUTION.descriptors],
  }
  ctx.effect(() => {
    let cancelled = false
    let unmount: (() => Promise<void>) | undefined
    void ctx.remote.$mount(contribution).then((dispose: () => Promise<void>) => {
      if (cancelled) {
        void dispose()
        return
      }
      unmount = dispose
      // Cordis only serves services a fiber declares in `inject`, and the
      // namespace service exists only after the mount — so the inject is
      // registered dynamically once the mount lands.
      injectRemoteNamespace(ctx, 'coralbricks', (namespaceCtx) => {
        if (namespace !== undefined) on.disconnected()
        const mounted = ++generation
        namespace = (namespaceCtx.remote as unknown as { coralbricks: CoralNamespace }).coralbricks
        on.connected()
        namespaceCtx.effect(() => () => {
          if (generation !== mounted) return
          generation++
          namespace = undefined
          on.disconnected()
        }, 'dsh-coralbricks-provider: remote namespace')
      })
    }, (error: unknown) => {
      mountError = readableErrorText(error)
    })
    return () => {
      generation++
      cancelled = true
      namespace = undefined
      if (unmount !== undefined) void unmount()
    }
  }, 'dsh-coralbricks-provider: remote mount')

  const call = async <T>(method: 'models' | 'quota' | 'probe', ...args: unknown[]): Promise<RemoteEnvelope<T>> => {
    if (namespace === undefined) {
      return { ok: false, error: { message: mountError ?? `coralbricks/${method} remote is not mounted` } }
    }
    const fn = namespace[method] as ((this: CoralNamespace, ...params: unknown[]) => Promise<RemoteEnvelope<T>>) | undefined
    if (typeof fn !== 'function') {
      return { ok: false, error: { message: `the Host serves no coralbricks/${method} endpoint` } }
    }
    try {
      return await fn.call(namespace, ...args)
    } catch (error: unknown) {
      return { ok: false, error: { message: readableErrorText(error) } }
    }
  }

  return {
    models: () => call<CoralCatalog>('models'),
    quota: () => call<CoralQuotaWire>('quota'),
    probe: () => call<CoralProbeWire>('probe'),
    get mounted() { return namespace !== undefined },
  }
}
