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
import type { LlmConfigurableProvider } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-credentials'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { Config, DEFAULT_API_BASE, resolveOptions, type ResolvedOptions } from './config.ts'
import { unwrapVolatileConfig } from './config-volatile.ts'
import { ModelCatalog } from './catalog.ts'
import { CoralBricksAdapter, PROVIDER, accountDisplayName } from './adapter.ts'
import { DEFAULT_ACCOUNT_ID, resolveAccounts, sameRoutes, type CoralAccount } from './accounts.ts'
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
  accountDisplayName,
  handleChatEvent,
} from './adapter.ts'
export type { CoralBricksAdapterDeps } from './adapter.ts'
export {
  DEFAULT_ACCOUNT_ID,
  DEFAULT_ROUTE,
  MAX_ACCOUNTS,
  ACCOUNT_ID_PATTERN,
  routeForAccountId,
  accountIdForRoute,
  resolveAccounts,
  accountForRoute,
  sameRoutes,
} from './accounts.ts'
export type { CoralAccount, AccountConfig } from './accounts.ts'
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

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** The loader committed an in-place volatile config update (field paths). */
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}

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
  const accounts = (): readonly CoralAccount[] => resolveAccounts(current())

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

  const credentialRefValue = (name: string) => credentialRef(name)

  const resolveAccountKey = async (account: CoralAccount): Promise<string | undefined> => {
    const credentials = ctx.get('credentials')
    const ref = credentialRefValue(account.apiKeyEnv)
    if (credentials !== undefined) {
      const hit = await credentials.resolve(ref)
      if (hit?.value !== undefined && hit.value.trim() !== '') return hit.value.trim()
    }
    const ambient = launchEnvironmentOf(ctx).get(ref)
    if (ambient !== undefined && ambient.value.length > 0) return ambient.value
    // Fall back to the default account's reference so a multi-account setup
    // that relies on one shared env var keeps working.
    if (account.id !== DEFAULT_ACCOUNT_ID) {
      const fallback = current().apiKeyEnv
      if (typeof fallback === 'string' && fallback.trim() !== '' && fallback.trim() !== account.apiKeyEnv) {
        return resolveRef(credentialRefValue(fallback.trim()))
      }
    }
    return undefined
  }

  const catalog = new ModelCatalog({
    options,
    resolveApiKey: async () => {
      const account = accounts()[0]
      return account === undefined ? undefined : resolveAccountKey(account)
    },
    onChange: () => { ctx.emit('llm/models-updated', PROVIDER) },
  })
  const adapter = new CoralBricksAdapter({
    options,
    accounts,
    resolveAccountKey,
    catalog,
    resolveAttachments: () => ctx.get('attachments'),
  })

  // One Models-page row per account. The default account's row keeps its
  // historical shape (`settingsPath: []`, the whole section configures it);
  // extra accounts point at `accounts.<id>` so the official editor edits that
  // account's fields and removing the row unsets exactly that account.
  const directoryEntries = (): LlmConfigurableProvider[] => accounts().map(account => ({
    provider: account.route,
    displayName: accountDisplayName(account),
    settingsNs: NS,
    settingsPath: account.id === DEFAULT_ACCOUNT_ID ? [] : ['accounts', account.id],
    defaultBaseURL: account.apiBaseOverride ?? DEFAULT_API_BASE,
    nativeAuth: { env: [account.apiKeyEnv], oauth: false },
  }))

  // A volatile config update (settings write, profile edit) can add or remove
  // accounts: re-register the adapter routes and directory rows, then tell
  // the pickers to re-read. Registration is idempotent per route set, and the
  // diff keeps quiet updates quiet.
  let registeredRoutes: readonly CoralAccount[] = []
  const adapterHandle = ctx.llm.registerAdapter(
    accounts().map(account => account.route),
    adapter,
  )
  const directoryHandle = ctx.llm.registerConfigurableProviders(directoryEntries())
  registeredRoutes = accounts()
  const syncAccounts = (): void => {
    const next = accounts()
    if (sameRoutes(registeredRoutes, next)) return
    registeredRoutes = next
    adapterHandle.replace(next.map(account => account.route))
    directoryHandle.replace(directoryEntries())
    ctx.emit('llm/models-updated', PROVIDER)
  }
  ctx.on('loader/volatile-update', () => { syncAccounts() })

  // The /coralbricks command rides the optional `commands` service: a child
  // fiber injects it, so it registers whenever the profile mounts
  // dsh-commands and the fiber simply never activates when it does not.
  ctx.inject(['commands'], (commandCtx) => {
    applyCoralCommands(commandCtx, {
      accounts,
      displayNameFor: accountDisplayName,
      getQuota: account => adapter.getQuota(account.id),
      listModels: account => catalog.list(undefined, {
        ...(account.apiBaseOverride === undefined ? {} : { apiBase: account.apiBaseOverride }),
        ...(account.apiKey === undefined ? {} : { apiKey: account.apiKey }),
      }),
      countVisible: account => adapter.listModels(account.route).then(models => models.length),
      getLocale: () => pickCommandLocale(options().lang),
    })
  })

  // The settings page's catalog and balance facts: served
  // Host-side through the Typert Gateway, so the browser never holds the key.
  applyCoralRemote(ctx, {
    accountFor: id => accounts().find(account => account.id === (id === undefined || id === '' ? DEFAULT_ACCOUNT_ID : id)),
    catalog,
    options,
    quotaFor: account => adapter.getQuota(account.id),
    probeFor: account => adapter.probe(account.id),
  })
}

export { NS as SETTINGS_NAMESPACE }
