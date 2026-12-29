/**
 * Compatibility helper for Cordis associated service keys.
 *
 * DSH 0.4 (cordis 4.3) renamed associated services from `remote.<name>` to
 * `remote:<name>`; 0.3.x (cordis 4.2) only knows the dotted spelling, while
 * 0.4 still silently normalizes dotted keys as a transition layer. Register
 * both spellings and attach once so one bundle works on both harness lines
 * and keeps working once the dotted compatibility layer is removed.
 *
 * @module dsh-coralbricks-provider/client/remote-namespace
 */
import type { Context } from '@deepseek-ai/cordis'

/**
 * Inject one Remote namespace and run `attach` in its inject-scoped context.
 * @param ctx - client context owning the inject fibers.
 * @param name - Remote namespace name (`coralbricks`, `settings`, `credentials`…).
 * @param attach - runs once while the namespace service is present.
 */
export function injectRemoteNamespace(
  ctx: Context,
  name: string,
  attach: (namespaceCtx: Context) => void,
): void {
  let attached = false
  const run = (namespaceCtx: Context): void => {
    if (attached) return
    attached = true
    namespaceCtx.effect(() => () => {
      attached = false
    }, `dsh-coralbricks-provider: remote ${name}`)
    attach(namespaceCtx)
  }
  // DSH 0.4+ associated service key.
  ctx.inject([`remote:${name}`], run)
  // DSH 0.3.x associated service key.
  ctx.inject([`remote.${name}`], run)
}
