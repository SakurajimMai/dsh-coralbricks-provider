/**
 * dsh-coralbricks-provider — DeepSeek Harness LLM provider plugin for
 * CoralBricks' OpenAI-compatible inference API (unofficial).
 *
 * Registers the `coralbricks` provider route on `ctx.llm` and declares it in
 * the configurable-provider directory, so the web Models page shows a
 * "Coral Bricks" card and the model picker lists the live catalog. Connection
 * facts are resolved per request from the live profile Config (volatile
 * fields, unwrapped per read) and the credential seam, so a changed key,
 * endpoint or cache path reaches the next request without a restart.
 *
 * ```yaml
 * - id: llm-coralbricks
 *   name: "dsh-coralbricks-provider"
 *   config:
 *     apiKeyEnv: CORAL_API_KEY
 * ```
 *
 * @module dsh-coralbricks-provider
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { Config, DEFAULT_API_BASE, DEFAULT_API_KEY_ENV, resolveOptions, type ResolvedOptions } from './config.ts'
import { unwrapVolatileConfig } from './config-volatile.ts'
import { ModelCatalog } from './catalog.ts'
import { CoralBricksAdapter, PROVIDER, PROVIDER_NAME } from './adapter.ts'
import { applyCoralRemote } from './remote.ts'
import { applyCoralCommands, pickCommandLocale } from './commands.ts'

export {
  Config,
  resolveOptions,
  normalizeApiBase,
  DEFAULT_API_KEY_ENV,
  DEFAULT_API_BASE,
  DEFAULT_MODELS_CACHE_PATH,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  MAX_OUTPUT_TOKEN_LIMIT,
  OMIT_OUTPUT_TOKENS,
  CONTEXT_WINDOW_MIN,
  CONTEXT_WINDOW_MAX,
} from './config.ts'
export type { ResolvedOptions } from './config.ts'
export { ModelCatalog, mergeLiveCatalog, CATALOG_TTL_MS, CATALOG_FILE_TTL_MS } from './catalog.ts'
export {
  DEFAULT_CONTEXT_WINDOW,
  tierOf,
  compareModels,
  modelBadge,
  modelIsVisible,
  effectiveModelName,
  effectiveContextWindow,
  effectiveMaxOutputTokens,
  toModelInfo,
} from './models.ts'
export type { CoralModel, ModelTier, ModelPricing, ModelReasoning } from './models.ts'
export {
  CoralBricksAdapter,
  PROVIDER,
  PROVIDER_NAME,
  providerNameFor,
  handleChatEvent,
} from './adapter.ts'
export type { CoralBricksAdapterDeps } from './adapter.ts'
export { fetchQuota, parseQuota } from './quota.ts'
export type { CoralQuota } from './quota.ts'
export { parseErrorBody, classifyProviderError, errorFromResponse, errorFromStreamEvent } from './errors.ts'
export { mapUsage, mapFinishReason, readChatStream } from './stream.ts'
export { buildChatBody, normalizeToolParameters } from './request.ts'
export { messagesToOpenAI, systemTextOf, longEdgeDimensions, requestImageTarget } from './messages.ts'
export { pickCommandLocale, commandDefinition, applyCoralCommands } from './commands.ts'
export type { CoralCommandDeps, CommandLocale } from './commands.ts'
export { applyCoralRemote, CoralBricksRemoteService } from './remote.ts'
export type { CoralRemoteDeps } from './remote.ts'
export {
  REMOTE_PACKAGE,
  REMOTE_SERVICE,
  REMOTE_NAMESPACE,
  MODELS_DESCRIPTOR,
  QUOTA_DESCRIPTOR,
  PROBE_DESCRIPTOR,
  REMOTE_CONTRIBUTION,
  modelsSchema,
  quotaSchema,
  probeSchema,
} from './wire.ts'
export type { CatalogModelOption, CoralCatalog, CoralQuotaWire, CoralProbeWire } from './wire.ts'

export const name = 'llm-coralbricks'
export const inject = ['llm']

const NS = 'llm-coralbricks'

/** The single provider route this plugin owns. */
export const PROVIDER_ROUTE = PROVIDER

export function apply(ctx: Context, config: Config): void {
  // The raw composition config as handed to `apply`. Everything downstream
  // reads through `current()`, which unwraps volatile references on every call
  // — the loader commits a settings write IN PLACE on the reference, so a
  // cached plain snapshot would go stale on the very next write.
  const current = (): Config => unwrapVolatileConfig(config)
  const options = (): ResolvedOptions => resolveOptions(current())

  const resolveRef = async (ref: ReturnType<typeof options>['apiKeyEnv']): Promise<string | undefined> => {
    const credentials = ctx.get('credentials')
    if (credentials !== undefined) {
      const hit = await credentials.resolve(ref)
      return hit?.value
    }
    // No credentials service means a headless profile: only the launch
    // environment (process, project `.env`, `$DSH_HOME/.env`) applies.
    const ambient = launchEnvironmentOf(ctx).get(ref)
    return ambient !== undefined && ambient.value.length > 0 ? ambient.value : undefined
  }

  const resolveApiKey = async (): Promise<string | undefined> => {
    const resolved = options()
    if (resolved.apiKey !== undefined) return resolved.apiKey
    const value = await resolveRef(resolved.apiKeyEnv)
    return value !== undefined && value.trim() !== '' ? value.trim() : undefined
  }

  const catalog = new ModelCatalog({
    options,
    resolveApiKey,
    onChange: () => { ctx.emit('llm/models-updated', PROVIDER) },
  })
  const adapter = new CoralBricksAdapter({
    options,
    resolveApiKey,
    catalog,
    resolveAttachments: () => ctx.get('attachments'),
  })

  // The Models page card. An empty `settingsPath` means the whole
  // `llm-coralbricks` section configures this provider.
  ctx.llm.registerConfigurableProviders([
    {
      provider: PROVIDER,
      displayName: PROVIDER_NAME,
      settingsNs: NS,
      settingsPath: [],
      defaultBaseURL: DEFAULT_API_BASE,
      nativeAuth: { env: [DEFAULT_API_KEY_ENV], oauth: false },
    },
  ])
  ctx.llm.registerAdapter([PROVIDER], adapter)

  // The /coralbricks command rides the optional `commands` service: a child
  // fiber injects it, so it registers whenever the profile mounts
  // dsh-commands and the fiber simply never activates when it does not.
  ctx.inject(['commands'], (commandCtx) => {
    applyCoralCommands(commandCtx, {
      options,
      getQuota: () => adapter.getQuota(),
      listModels: () => catalog.list(),
      getLocale: () => pickCommandLocale(options().lang),
    })
  })

  // The settings page's catalog and balance facts: served
  // Host-side through the Typert Gateway, so the browser never holds the key.
  applyCoralRemote(ctx, {
    catalog,
    options,
    quota: () => adapter.getQuota(),
    probe: () => adapter.probe(),
  })
}

export { NS as SETTINGS_NAMESPACE }
