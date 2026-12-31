import test from 'node:test'
import assert from 'node:assert/strict'
import { CoralAccountsController, type AccountsState } from '../src/client/accounts.ts'
import type {
  CredentialsApi,
  RemoteEnvelope,
  SettingsMutationReport,
  SettingsPathOp,
  SettingsScope,
  SettingsScopeSnapshot,
} from '../src/client/settings-contract.ts'
import type { CoralProbeWire, CoralQuotaWire } from '../src/wire.ts'

/** A settings scope whose mutate applies nested path ops. */
class NestedFakeScope implements SettingsScope<Record<string, unknown>> {
  value: Record<string, unknown>
  revision = 1
  writable = true
  ops: SettingsPathOp[][] = []
  private readonly listeners = new Set<() => void>()

  constructor(value: Record<string, unknown> = {}) {
    this.value = value
  }

  getSnapshot(): SettingsScopeSnapshot<Record<string, unknown>> {
    return {
      status: 'ready',
      value: this.value,
      base: this.value,
      user: this.value,
      revision: this.revision,
      writable: this.writable,
      mode: 'host',
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async set(field: string, value: unknown): Promise<void> {
    this.value = { ...this.value, [field]: value }
    for (const listener of this.listeners) listener()
  }

  async unset(field: string): Promise<void> {
    const next = { ...this.value }
    delete next[field]
    this.value = next
    for (const listener of this.listeners) listener()
  }

  async mutate(ops: readonly SettingsPathOp[]): Promise<SettingsMutationReport> {
    this.ops.push([...ops])
    let next: Record<string, unknown> = { ...this.value }
    for (const op of ops) {
      let cursor = next
      for (const key of op.path.slice(0, -1)) {
        const child = cursor[key]
        if (typeof child !== 'object' || child === null) cursor[key] = {}
        cursor = cursor[key] as Record<string, unknown>
      }
      const last = op.path.at(-1)!
      if (op.op === 'set') cursor[last] = op.value
      else delete cursor[last]
    }
    this.value = next
    this.revision += 1
    for (const listener of this.listeners) listener()
    return { result: 'accepted' }
  }
}

function fakeApi() {
  const stored = new Map<string, string>([['CORAL_PERSONAL', 'cb_old']])
  const credentials: CredentialsApi = {
    async describe(refs: string[]) {
      return {
        ok: true as const,
        value: Object.fromEntries(refs.map(ref => [ref, { configured: stored.has(ref), writable: true }])),
      }
    },
    async set(ref: string, value: string) {
      stored.set(ref, value)
      return { ok: true as const, value: undefined }
    },
    async unset(ref: string) {
      stored.delete(ref)
      return { ok: true as const, value: undefined }
    },
  }
  const quotaCalls: string[] = []
  const probeCalls: string[] = []
  return {
    stored,
    credentials,
    async quota(accountId?: string): Promise<RemoteEnvelope<CoralQuotaWire>> {
      quotaCalls.push(accountId ?? 'default')
      return accountId === 'billing'
        ? { ok: true as const, value: { currency: 'USD', balance: 7.25, fetchedAt: 1 } }
        : { ok: false as const, error: { message: 'no key' } }
    },
    async probe(accountId?: string): Promise<RemoteEnvelope<CoralProbeWire>> {
      probeCalls.push(accountId ?? 'default')
      return { ok: true as const, value: { ok: true, status: 200 } }
    },
    quotaCalls,
    probeCalls,
  }
}

function makeController(value: Record<string, unknown>) {
  const scope = new NestedFakeScope(value)
  const api = fakeApi()
  const controller = new CoralAccountsController(scope, api)
  controller.refresh()
  return { scope, api, controller }
}

function rowsOf(state: AccountsState): Array<{ id: string; label: string; mode: string; env: string }> {
  return state.accounts.map(row => ({ id: row.id, label: row.labelDraft, mode: row.mode, env: row.keyEnvDraft }))
}

test('project lists stored accounts with blank env when unset (derived default applies)', () => {
  const { controller, api } = makeController({
    accounts: {
      personal: { label: 'Personal Unlimited', mode: 'subscription' },
      billing: { mode: 'api', apiKeyEnv: 'CORAL_BILLING' },
    },
  })
  const rows = rowsOf(controller.getSnapshot())
  assert.deepEqual(rows, [
    { id: 'personal', label: 'Personal Unlimited', mode: 'subscription', env: '' },
    { id: 'billing', label: '', mode: 'api', env: 'CORAL_BILLING' },
  ])
  // The effective reference for an unset env derives from the id.
  void api
})

test('add writes one account entry and rejects duplicates and bad ids', async () => {
  const { scope, controller } = makeController({ accounts: { personal: { mode: 'api' } } })
  controller.openAdd(true)
  controller.editAdd('id', 'personal')
  await controller.add()
  assert.equal(controller.getSnapshot().addError, 'duplicate id')

  controller.editAdd('id', 'bad id!')
  await controller.add()
  assert.equal(controller.getSnapshot().addError, 'invalid id')

  controller.editAdd('id', 'coding')
  controller.editAdd('label', 'Coding Agent Plan')
  controller.editAddMode('subscription')
  const report = await controller.add()
  assert.equal(report.result, 'accepted')
  assert.deepEqual(scope.ops.at(-1), [
    { op: 'set', path: ['accounts', 'coding'], value: { mode: 'subscription', label: 'Coding Agent Plan' } },
  ])
  assert.deepEqual(Object.keys(scope.value.accounts as object).sort(), ['coding', 'personal'])
})

test('remove unsets exactly one account entry', async () => {
  const { scope, controller } = makeController({
    accounts: { personal: { mode: 'api' }, coding: { mode: 'api' } },
  })
  const report = await controller.remove('personal')
  assert.equal(report.result, 'accepted')
  assert.deepEqual(scope.ops.at(-1), [{ op: 'unset', path: ['accounts', 'personal'] }])
  assert.deepEqual(Object.keys(scope.value.accounts as object), ['coding'])
})

test('save stages per-account fields into nested path ops', async () => {
  const { scope, controller } = makeController({
    accounts: { personal: { label: 'Old', mode: 'api', maxConcurrency: 2 } },
  })
  controller.edit('personal', 'label', 'Personal Unlimited')
  controller.editMode('personal', 'subscription')
  controller.edit('personal', 'maxConcurrency', '')
  const report = await controller.save('personal')
  assert.equal(report.result, 'accepted')
  assert.deepEqual(scope.ops.at(-1), [
    { op: 'set', path: ['accounts', 'personal', 'label'], value: 'Personal Unlimited' },
    { op: 'set', path: ['accounts', 'personal', 'mode'], value: 'subscription' },
    { op: 'unset', path: ['accounts', 'personal', 'maxConcurrency'] },
  ])
})

test('account keys ride the credentials seam under the stored reference', async () => {
  const { api, controller } = makeController({
    accounts: { personal: { label: 'Personal Unlimited', mode: 'api' } },
  })
  const saved = await controller.setAccountKey('personal', 'cb_new_key')
  assert.deepEqual(saved, { ok: true })
  assert.equal(api.stored.get('CORAL_API_KEY_PERSONAL'), 'cb_new_key')
  const row = controller.getSnapshot().accounts[0]!
  assert.equal(row.keyConfigured, true)
  assert.equal(row.keyWritable, true)
})

test('quota runs per account and skips subscription rows', async () => {
  const { api, controller } = makeController({
    accounts: {
      billing: { mode: 'api', apiKeyEnv: 'CORAL_BILLING' },
      personal: { label: 'Personal Unlimited', mode: 'subscription' },
    },
  })
  await controller.refreshQuota('billing')
  let row = controller.getSnapshot().accounts.find(entry => entry.id === 'billing')!
  assert.equal(row.quota.value?.balance, 7.25)
  await controller.refreshQuota('personal')
  row = controller.getSnapshot().accounts.find(entry => entry.id === 'personal')!
  assert.equal(row.quota.value, undefined)
  await controller.probe('billing')
  assert.deepEqual(api.probeCalls, ['billing'])
  assert.equal(controller.getSnapshot().accounts.find(entry => entry.id === 'billing')!.probe.status, 'ok')
})
