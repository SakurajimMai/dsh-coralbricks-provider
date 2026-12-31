/**
 * Browser half of the dsh-coralbricks-provider bundle: the "Coral Bricks"
 * settings page (`settings.section`, id `coralbricks`) and the Models-page
 * provider card (`settings.models.provider-card`, key `llm-coralbricks`).
 *
 * The API key is written through the credentials domain (the `CORAL_API_KEY`
 * reference the plugin resolves via `ctx.remote.credentials`), never as a
 * settings value, and every other fact through the `llm-coralbricks`
 * namespace — so a saved key or endpoint reaches the very next request and the
 * key literal cannot land in a settings document.
 *
 * @module dsh-coralbricks-provider/client
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: the client-service augmentations (`slots`/`remote`/`locale` on
// Context) and the `settings.section` SlotMap entry.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { createSettingsScope, type SettingsRemoteNamespace, type SettingsScopeContext } from './settings-scope.ts'
import { CoralSettingsController, CORAL_NS, type PageState } from './settings.ts'
import { CoralAccountsController, type AccountsState } from './accounts.ts'
import type { CredentialsApi } from './settings-contract.ts'
import { mountCoralRemote } from './remote.ts'
import { CoralSettingsPage } from './section.tsx'
import { CoralProviderCard } from './card.tsx'
import { PAGE_CSS, PAGE_CSS_ID } from './styles.ts'
import { zh, en } from './locales.ts'
import { createSnapshotStore } from './snapshot-store.ts'
import { injectRemoteNamespace } from './remote-namespace.ts'

/** Install one stylesheet by id and return a disposer for its owning effect. */
function injectCss(id: string, css: string): () => void {
  if (typeof document === 'undefined') return () => {}
  const existing = document.querySelector(`style[data-plugin-css="${id}"]`)
  if (existing !== null) {
    if (existing.textContent !== css) existing.textContent = css
    return () => {}
  }
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-coralbricks-provider'
  tag.dataset.pluginCss = id
  tag.textContent = css
  document.head.appendChild(tag)
  return () => tag.remove()
}

/**
 * Client plugin body. Gates on `slots`, `locale` and `remote`; the credentials
 * namespace is the activation gate for the surfaces below, so a profile whose
 * Host serves no credentials namespace simply never mounts the page.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => injectCss(PAGE_CSS_ID, PAGE_CSS), 'dsh-coralbricks-provider: page css')
  ctx.effect(() => ctx.locale.register('settings.coralbricks', { zh, en }), 'dsh-coralbricks-provider: page copy')
  injectRemoteNamespace(ctx, 'credentials', (remoteCtx) => {
    const credentials = (remoteCtx.remote as unknown as { credentials: CredentialsApi }).credentials
    applyClientSurfaces(remoteCtx, credentials)
  })
}

/** Mount the one shared UI implementation. */
function applyClientSurfaces(ctx: Context, credentials: CredentialsApi): void {
  // This plugin's own binding of the `llm-coralbricks` namespace over the
  // settings Remote (`remote:settings` on DSH 0.4+, `remote.settings` on
  // 0.3.x). The namespace object is captured from an INJECT-SCOPED context,
  // never read off `ctx.remote`: the settings namespace is a Cordis service
  // associated with `remote`, and reading it without inject throws.
  let settingsNamespace: SettingsRemoteNamespace | undefined
  const scope = createSettingsScope<Record<string, unknown>>(
    ctx as unknown as SettingsScopeContext,
    CORAL_NS,
    () => settingsNamespace,
  )
  ctx.effect(() => () => { void scope.dispose() }, 'dsh-coralbricks-provider: settings scope')
  injectRemoteNamespace(ctx, 'settings', (settingsCtx) => {
    const mounted = (settingsCtx.remote as unknown as { settings: SettingsRemoteNamespace }).settings
    if (settingsNamespace !== undefined && settingsNamespace !== mounted) scope.reset()
    settingsNamespace = mounted
    scope.refresh()
    settingsCtx.effect(() => () => {
      if (settingsNamespace !== mounted) return
      settingsNamespace = undefined
      scope.reset()
    }, 'dsh-coralbricks-provider: settings namespace')
  })

  let controller: CoralSettingsController | undefined
  const remote = mountCoralRemote(ctx, {
    connected() {
      controller?.refreshSettings()
      void controller?.refreshCredentials()
      void controller?.refreshCatalog()
      accountsController?.refresh()
    },
    disconnected() {
      // Keep the last snapshot; the next connection re-reads it.
    },
  })
  controller = new CoralSettingsController(scope, {
    credentials,
    models: () => remote.models(),
    quota: () => remote.quota(),
    probe: () => remote.probe(),
  })
  ctx.effect(() => () => controller?.dispose(), 'dsh-coralbricks-provider: settings controller')

  const accountsController = new CoralAccountsController(scope, {
    credentials,
    quota: accountId => remote.quota(accountId),
    probe: accountId => remote.probe(accountId),
  })
  ctx.effect(() => () => accountsController.dispose(), 'dsh-coralbricks-provider: accounts controller')

  const accountsStore = createSnapshotStore<AccountsState>(accountsController.getSnapshot())
  accountsController.subscribe(() => accountsStore.set(accountsController.getSnapshot()))

  const store = createSnapshotStore<PageState>(controller.getSnapshot())
  controller.subscribe(() => store.set(controller.getSnapshot()))

  const injected = () => ({
    hooks: { coralSettings: store, coralAccounts: accountsStore },
    edit: (field: 'apiBase' | 'contextWindow' | 'maxOutputTokens' | 'maxConcurrency', text: string) => controller?.edit(field, text),
    editMode: (mode: 'api' | 'subscription') => controller?.editMode(mode),
    editModelName: (id: string, text: string) => controller?.editModelName(id, text),
    editContextOverride: (id: string, text: string) => controller?.editContextOverride(id, text),
    toggleModel: (id: string, visible: boolean) => controller?.toggleModel(id, visible),
    setPromptCacheKey: (value: boolean) => controller?.setPromptCacheKey(value),
    resetModels: () => controller?.resetModels(),
    save: () => { void controller?.save() },
    discard: () => controller?.discard(),
    refreshQuota: () => { void controller?.refreshQuota() },
    refreshCatalog: () => { void controller?.refreshCatalog() },
    refreshCredentials: () => { void controller?.refreshCredentials() },
    refreshSettings: () => controller?.refreshSettings(),
    probe: () => { void controller?.probe() },
    setApiKey: async (value: string) => controller === undefined
      ? { ok: false, message: 'settings controller is not ready' }
      : controller.setApiKey(value),
    clearApiKey: async () => controller === undefined
      ? { ok: false, message: 'settings controller is not ready' }
      : controller.clearApiKey(),
    useCoralAccounts: <T,>(selector: (state: AccountsState) => T): T => {
      const snapshot = accountsController.getSnapshot()
      return selector(snapshot)
    },
    editAccount: (id: string, field: 'label' | 'apiKeyEnv' | 'maxConcurrency', text: string) => accountsController.edit(id, field, text),
    editAccountMode: (id: string, mode: 'api' | 'subscription') => accountsController.editMode(id, mode),
    saveAccount: (id: string) => { void accountsController.save(id) },
    discardAccounts: () => accountsController.discard(),
    removeAccount: (id: string) => { void accountsController.remove(id) },
    addAccountOpen: (open: boolean) => accountsController.openAdd(open),
    editAdd: (field: 'id' | 'label', text: string) => accountsController.editAdd(field, text),
    editAddMode: (mode: 'api' | 'subscription') => accountsController.editAddMode(mode),
    addAccount: () => { void accountsController.add() },
    refreshAccountQuota: (id: string) => { void accountsController.refreshQuota(id) },
    probeAccount: (id: string) => { void accountsController.probe(id) },
    setAccountKey: async (id: string, value: string) => accountsController.setAccountKey(id, value),
    clearAccountKey: async (id: string) => accountsController.clearAccountKey(id),
  })

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'coralbricks',
    order: 13,
    label: () => ctx.locale.bind('settings.coralbricks')('nav'),
    locale: 'settings.coralbricks',
    inject: injected,
  }, CoralSettingsPage))

  // The Models-page provider card: a keyed slot the Models section dispatches
  // with `entryKey = settingsNs` on every provider row of an adapter family.
  // On a build without this slot the declaration never exists and
  // `slots.inject` never fires — the registration silently does not happen.
  ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
    name: 'settings.models.provider-card',
    key: 'llm-coralbricks',
    locale: 'settings.coralbricks',
    inject: injected,
  }, CoralProviderCard))
}

export const inject: readonly string[] = [
  'slots',
  'locale',
  'remote',
]
