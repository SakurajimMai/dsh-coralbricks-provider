import test from 'node:test'
import assert from 'node:assert/strict'
import { useSyncExternalStore } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import type { AccountsState } from '../src/client/accounts.ts'
import { CoralSettingsPage } from '../src/client/section.tsx'
import { CoralSettingsController, type PageState } from '../src/client/settings.ts'
import { en } from '../src/client/locales.ts'
import type { SettingsScope, SettingsScopeSnapshot, SettingsPathOp, SettingsMutationReport, CredentialsApi } from '../src/client/settings-contract.ts'

class Scope implements SettingsScope<Record<string, unknown>> {
  value: Record<string, unknown> = { apiKeyEnv: 'CORAL_API_KEY' }
  revision = 1
  private readonly listeners = new Set<() => void>()
  getSnapshot(): SettingsScopeSnapshot<Record<string, unknown>> {
    return {
      status: 'ready', value: this.value, base: this.value, user: this.value,
      revision: this.revision, writable: true, mode: 'host',
    }
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  async set(): Promise<void> {}
  async unset(): Promise<void> {}
  async mutate(_ops: readonly SettingsPathOp[]): Promise<SettingsMutationReport> {
    this.revision += 1
    for (const listener of this.listeners) listener()
    return { result: 'accepted' }
  }
}

function t(key: keyof typeof en, params?: Record<string, unknown>): string {
  const template = en[key] ?? key
  return params === undefined
    ? template
    : template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

function makeController() {
  const credentials: CredentialsApi = {
    async describe(refs) {
      return { ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: true, writable: true, preview: 'cb_***' }])) }
    },
    async set() { return { ok: true, value: undefined } },
    async unset() { return { ok: true, value: undefined } },
  }
  return new CoralSettingsController(new Scope(), {
    credentials,
    async models() {
      return {
        ok: true,
        value: {
          models: [
            { id: 'deepseek-v4.1-flash-fast', name: 'DeepSeek V4.1 Flash Fast', tier: 'fast', contextWindow: 1_048_576, inputModalities: ['text'], pricing: { inputPerM: 0.45, cacheReadPerM: 0.009, outputPerM: 1.8 }, reasoning: ['none', 'low', 'high', 'max'], visible: true },
          ],
        },
      }
    },
    async quota() { return { ok: true, value: { currency: 'USD', balance: 12.5, fetchedAt: 1 } } },
    async probe() { return { ok: true, value: { ok: true, status: 200 } } },
  })
}

test('settings page renders the catalog, key status and balance', async () => {
  const controller = makeController()
  await controller.refreshCredentials()
  await controller.refreshCatalog()
  await controller.refreshQuota()

  const useCoralSettings = <T,>(selector: (state: PageState) => T): T => {
    const state = useSyncExternalStore(
      listener => controller.subscribe(listener),
      () => controller.getSnapshot(),
    )
    return selector(state)
  }
  const props = {
    t: t as never,
    useCoralSettings,
    edit: (field: 'apiBase' | 'contextWindow' | 'maxOutputTokens' | 'maxConcurrency', text: string) => controller.edit(field, text),
    editMode: (mode: 'api' | 'subscription') => controller.editMode(mode),
    editModelName: (id: string, text: string) => controller.editModelName(id, text),
    editContextOverride: (id: string, text: string) => controller.editContextOverride(id, text),
    toggleModel: (id: string, visible: boolean) => controller.toggleModel(id, visible),
    setPromptCacheKey: (value: boolean) => controller.setPromptCacheKey(value),
    resetModels: () => controller.resetModels(),
    save: () => { void controller.save() },
    discard: () => controller.discard(),
    refreshQuota: () => { void controller.refreshQuota() },
    refreshCatalog: () => { void controller.refreshCatalog() },
    refreshCredentials: () => { void controller.refreshCredentials() },
    refreshSettings: () => controller.refreshSettings(),
    probe: () => { void controller.probe() },
    setApiKey: (value: string) => controller.setApiKey(value),
    clearApiKey: () => controller.clearApiKey(),
    ...accountsProps,
  }

  let renderer: TestRenderer.ReactTestRenderer
  await act(async () => {
    renderer = TestRenderer.create(<CoralSettingsPage {...props} />)
  })
  const text = JSON.stringify(renderer!.toJSON())
  assert.match(text, /Coral Bricks/)
  assert.match(text, /deepseek-v4\.1-flash-fast/)
  assert.match(text, /\$12\.50/)
  assert.match(text, /Configured/)
  assert.match(text, /0\.45/)
  const selection = () => renderer!.root.findByProps({ role: 'status' }).children.join('')
  const check = renderer!.root.findByProps({ 'aria-label': 'Show: deepseek-v4.1-flash-fast' })
  await act(async () => { check.props.onChange({ target: { checked: false } }) })
  assert.equal(selection(), '0 of 1 models selected')
  const showAll = renderer!.root.findAllByType('button').find(button => button.children.includes('Show all'))
  assert.ok(showAll)
  await act(async () => { showAll.props.onClick() })
  assert.equal(selection(), '1 of 1 models selected')
  assert.equal(check.props.checked, true)
  controller.dispose()
  await act(async () => { renderer!.unmount() })
})

test('settings page shows the subscription panel instead of the balance in subscription mode', async () => {
  const controller = makeController()
  await controller.refreshCredentials()
  await controller.refreshCatalog()
  controller.editMode('subscription')
  const useCoralSettings = <T,>(selector: (state: PageState) => T): T => {
    const state = useSyncExternalStore(
      listener => controller.subscribe(listener),
      () => controller.getSnapshot(),
    )
    return selector(state)
  }
  const props = {
    t: t as never,
    useCoralSettings,
    edit: (field: 'apiBase' | 'contextWindow' | 'maxOutputTokens' | 'maxConcurrency', text: string) => controller.edit(field, text),
    editMode: (mode: 'api' | 'subscription') => controller.editMode(mode),
    editModelName: (id: string, text: string) => controller.editModelName(id, text),
    editContextOverride: (id: string, text: string) => controller.editContextOverride(id, text),
    toggleModel: (id: string, visible: boolean) => controller.toggleModel(id, visible),
    setPromptCacheKey: (value: boolean) => controller.setPromptCacheKey(value),
    resetModels: () => controller.resetModels(),
    save: () => { void controller.save() },
    discard: () => controller.discard(),
    refreshQuota: () => { void controller.refreshQuota() },
    refreshCatalog: () => { void controller.refreshCatalog() },
    refreshCredentials: () => { void controller.refreshCredentials() },
    refreshSettings: () => controller.refreshSettings(),
    probe: () => { void controller.probe() },
    setApiKey: (value: string) => controller.setApiKey(value),
    clearApiKey: () => controller.clearApiKey(),
    ...accountsProps,
  }
  let renderer: TestRenderer.ReactTestRenderer
  await act(async () => {
    renderer = TestRenderer.create(<CoralSettingsPage {...props} />)
  })
  const text = JSON.stringify(renderer!.toJSON())
  assert.match(text, /Subscription plan/)
  assert.match(text, /Flat monthly subscription/)
  assert.match(text, /Unlimited tokens/)
  assert.doesNotMatch(text, /Prepaid balance/)
  controller.dispose()
  await act(async () => { renderer!.unmount() })
})

test('switching from stored subscription to unsaved api mode does not query quota before save', async () => {
  const scope = new Scope()
  scope.value = { apiKeyEnv: 'CORAL_API_KEY', mode: 'subscription' }
  let quotaCalls = 0
  const credentials: CredentialsApi = {
    async describe(refs) {
      return { ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: true, writable: true }])) }
    },
    async set() { return { ok: true, value: undefined } },
    async unset() { return { ok: true, value: undefined } },
  }
  const controller = new CoralSettingsController(scope, {
    credentials,
    async models() { return { ok: true, value: { models: [] } } },
    async quota() { quotaCalls += 1; return { ok: false, error: { message: 'subscription mode has no balance' } } },
    async probe() { return { ok: true, value: { ok: true, status: 200 } } },
  })
  await controller.refreshCredentials()
  const useCoralSettings = <T,>(selector: (state: PageState) => T): T => {
    const state = useSyncExternalStore(
      listener => controller.subscribe(listener),
      () => controller.getSnapshot(),
    )
    return selector(state)
  }
  const props = {
    t: t as never,
    useCoralSettings,
    edit: (field: 'apiBase' | 'contextWindow' | 'maxOutputTokens' | 'maxConcurrency', text: string) => controller.edit(field, text),
    editMode: (mode: 'api' | 'subscription') => controller.editMode(mode),
    editModelName: (id: string, text: string) => controller.editModelName(id, text),
    editContextOverride: (id: string, text: string) => controller.editContextOverride(id, text),
    toggleModel: (id: string, visible: boolean) => controller.toggleModel(id, visible),
    setPromptCacheKey: (value: boolean) => controller.setPromptCacheKey(value),
    resetModels: () => controller.resetModels(),
    save: () => { void controller.save() },
    discard: () => controller.discard(),
    refreshQuota: () => { void controller.refreshQuota() },
    refreshCatalog: () => { void controller.refreshCatalog() },
    refreshCredentials: () => { void controller.refreshCredentials() },
    refreshSettings: () => controller.refreshSettings(),
    probe: () => { void controller.probe() },
    setApiKey: (value: string) => controller.setApiKey(value),
    clearApiKey: () => controller.clearApiKey(),
    ...accountsProps,
  }
  let renderer: TestRenderer.ReactTestRenderer
  await act(async () => {
    renderer = TestRenderer.create(<CoralSettingsPage {...props} />)
  })
  await act(async () => { controller.editMode('api') })
  assert.equal(quotaCalls, 0)
  controller.dispose()
  await act(async () => { renderer!.unmount() })
})

const accountsProps = {
  useCoralAccounts: <T,>(selector: (state: AccountsState) => T): T =>
    selector({
      status: 'ready' as const,
      writable: true,
      accounts: [],
      add: { open: false, id: '', label: '', mode: 'subscription' as const, invalidId: false, duplicate: false },
      savedCount: 0,
    }),
  editAccount: () => undefined,
  editAccountMode: () => undefined,
  saveAccount: () => undefined,
  discardAccounts: () => undefined,
  removeAccount: () => undefined,
  addAccountOpen: () => undefined,
  editAdd: () => undefined,
  editAddMode: () => undefined,
  addAccount: () => undefined,
  refreshAccountQuota: () => undefined,
  probeAccount: () => undefined,
  setAccountKey: async () => ({ ok: true }),
  clearAccountKey: async () => ({ ok: true }),
}



test('settings page renders the accounts manager rows', async () => {
  const controller = makeController()
  await controller.refreshCredentials()
  await controller.refreshCatalog()

  const accountsState: AccountsState = {
    status: 'ready',
    writable: true,
    accounts: [{
      id: 'coding',
      route: 'coralbricks-coding',
      label: 'Coding Agent Plan',
      labelDraft: 'Coding Agent Plan',
      labelDirty: false,
      mode: 'subscription',
      modeDirty: false,
      apiKeyEnv: '',
      keyEnvDraft: '',
      keyEnvDirty: false,
      keyConfigured: true,
      keyWritable: true,
      concurrencyDraft: '',
      concurrencyDirty: false,
      quota: { loading: false },
      probe: { status: 'idle' },
    }],
    add: { open: false, id: '', label: '', mode: 'subscription' as const, invalidId: false, duplicate: false },
    savedCount: 0,
  }
  const accountsPropsLocal = {
    ...accountsProps,
    useCoralAccounts: <T,>(selector: (state: AccountsState) => T): T => selector(accountsState),
  }

  const useCoralSettings = <T,>(selector: (state: PageState) => T): T => {
    const state = useSyncExternalStore(
      listener => controller.subscribe(listener),
      () => controller.getSnapshot(),
    )
    return selector(state)
  }
  const props = {
    t: t as never,
    useCoralSettings,
    edit: (field: 'apiBase' | 'maxConcurrency' | 'contextWindow' | 'maxOutputTokens', text: string) => controller.edit(field, text),
    editMode: (mode: 'api' | 'subscription') => controller.editMode(mode),
    editModelName: (id: string, text: string) => controller.editModelName(id, text),
    editContextOverride: (id: string, text: string) => controller.editContextOverride(id, text),
    toggleModel: (id: string, visible: boolean) => controller.toggleModel(id, visible),
    setPromptCacheKey: (value: boolean) => controller.setPromptCacheKey(value),
    resetModels: () => controller.resetModels(),
    save: () => { void controller.save() },
    discard: () => controller.discard(),
    refreshQuota: () => { void controller.refreshQuota() },
    refreshCatalog: () => { void controller.refreshCatalog() },
    refreshCredentials: () => { void controller.refreshCredentials() },
    refreshSettings: () => controller.refreshSettings(),
    probe: () => { void controller.probe() },
    setApiKey: (value: string) => controller.setApiKey(value),
    clearApiKey: () => controller.clearApiKey(),
    ...accountsPropsLocal,
  }

  let renderer: TestRenderer.ReactTestRenderer
  await act(async () => {
    renderer = TestRenderer.create(<CoralSettingsPage {...props} />)
  })
  const text = JSON.stringify(renderer!.toJSON())
  assert.match(text, /coralbricks-coding/)
  assert.match(text, /Coding Agent Plan/)
  controller.dispose()
  await act(async () => { renderer!.unmount() })
})
