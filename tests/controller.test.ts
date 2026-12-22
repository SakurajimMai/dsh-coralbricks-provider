import test from 'node:test'
import assert from 'node:assert/strict'
import { CoralSettingsController } from '../src/client/settings.ts'
import type {
  CredentialsApi,
  RemoteEnvelope,
  SettingsMutationReport,
  SettingsPathOp,
  SettingsScope,
  SettingsScopeSnapshot,
} from '../src/client/settings-contract.ts'
import type { CoralCatalog, CoralProbeWire, CoralQuotaWire } from '../src/wire.ts'

class FakeScope implements SettingsScope<Record<string, unknown>> {
  value: Record<string, unknown>
  revision = 1
  writable = true
  private readonly listeners = new Set<() => void>()
  ops: SettingsPathOp[][] = []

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
  }

  async unset(field: string): Promise<void> {
    const next = { ...this.value }
    delete next[field]
    this.value = next
  }

  async mutate(ops: readonly SettingsPathOp[]): Promise<SettingsMutationReport> {
    this.ops.push([...ops])
    const next = { ...this.value }
    for (const op of ops) {
      const key = String(op.path[0])
      if (op.op === 'set') next[key] = op.value
      else delete next[key]
    }
    this.value = next
    this.revision += 1
    for (const listener of this.listeners) listener()
    return { result: 'accepted' }
  }
}

function fakeApi(options: { configured?: boolean } = {}) {
  const stored = new Map<string, string>()
  if (options.configured === true) stored.set('CORAL_API_KEY', 'cb_secret')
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
  return {
    stored,
    credentials,
    async models(): Promise<RemoteEnvelope<CoralCatalog>> {
      return {
        ok: true,
        value: {
          models: [
            { id: 'deepseek-v4.1-flash-fast', name: 'DeepSeek V4.1 Flash Fast', tier: 'fast', contextWindow: 1_048_576, inputModalities: ['text'], pricing: { inputPerM: 0.45, cacheReadPerM: 0.009, outputPerM: 1.8 }, reasoning: ['none', 'low', 'high', 'max'], visible: true },
            { id: 'qwen4-35b-a3b', name: 'Qwen4 35B A3B Standard', tier: 'standard', contextWindow: 1_048_576, inputModalities: ['text'], visible: true },
          ],
        },
      }
    },
    async quota(): Promise<RemoteEnvelope<CoralQuotaWire>> {
      return { ok: true, value: { currency: 'USD', balance: 12.5, fetchedAt: 1 } }
    },
    async probe(): Promise<RemoteEnvelope<CoralProbeWire>> {
      return { ok: true, value: { ok: true, status: 200 } }
    },
  }
}

test('controller stages edits and saves them in one atomic mutation', async () => {
  const scope = new FakeScope({ apiKeyEnv: 'CORAL_API_KEY' })
  const api = fakeApi({ configured: true })
  const controller = new CoralSettingsController(scope, api as never)
  await controller.refreshCredentials()
  await controller.refreshCatalog()

  controller.edit('apiBase', 'https://example.test/v1')
  controller.edit('contextWindow', '32K')
  controller.edit('maxOutputTokens', '0')
  controller.setPromptCacheKey(false)
  controller.editModelName('deepseek-v4.1-flash-fast', 'Fast One')
  controller.editContextOverride('deepseek-v4.1-flash-fast', '65536')
  controller.toggleModel('qwen4-35b-a3b', false)

  const staged = controller.getSnapshot()
  assert.equal(staged.dirty, true)
  assert.equal(staged.invalid, false)
  assert.equal(staged.models.find(model => model.id === 'deepseek-v4.1-flash-fast')?.nameDraft, 'Fast One')

  const report = await controller.save()
  assert.equal(report.result, 'accepted')
  assert.equal(scope.ops.length, 1)
  assert.equal(scope.value.apiBase, 'https://example.test/v1')
  assert.equal(scope.value.contextWindow, 32_000)
  assert.equal(scope.value.maxOutputTokens, 0)
  assert.equal(scope.value.promptCacheKey, false)
  assert.deepEqual(scope.value.modelNames, { 'deepseek-v4.1-flash-fast': 'Fast One' })
  assert.deepEqual(scope.value.contextWindowOverrides, { 'deepseek-v4.1-flash-fast': 65_536 })
  assert.deepEqual(scope.value.modelVisibility, {
    'deepseek-v4.1-flash-fast': true,
    'qwen4-35b-a3b': false,
  })
  const saved = controller.getSnapshot()
  assert.equal(saved.dirty, false)
  assert.equal(saved.savedCount, 1)
  controller.dispose()
})

test('invalid staged fields block the save', async () => {
  const scope = new FakeScope({})
  const controller = new CoralSettingsController(scope, fakeApi() as never)
  await controller.refreshCatalog()
  controller.edit('contextWindow', 'abc')
  assert.equal(controller.getSnapshot().invalid, true)
  const report = await controller.save()
  assert.equal(report.result, 'failed')
  assert.equal(scope.ops.length, 0)
  controller.edit('contextWindow', '99999999999')
  assert.equal(controller.getSnapshot().contextWindow.invalid, 'tooLarge')
  controller.edit('contextWindow', '100')
  assert.equal(controller.getSnapshot().invalid, false)
  controller.dispose()
})

test('API key writes validate format and go through the credentials seam', async () => {
  const scope = new FakeScope({})
  const api = fakeApi()
  const controller = new CoralSettingsController(scope, api as never)
  assert.deepEqual(await controller.setApiKey('bad key\n'), { ok: false, message: 'format' })
  assert.equal(api.stored.size, 0)
  assert.deepEqual(await controller.setApiKey('  cb_abc123  '), { ok: true })
  assert.equal(api.stored.get('CORAL_API_KEY'), 'cb_abc123')
  await controller.refreshCredentials()
  assert.equal(controller.getSnapshot().apiKeyConfigured, true)
  assert.deepEqual(await controller.clearApiKey(), { ok: true })
  assert.equal(api.stored.has('CORAL_API_KEY'), false)
  controller.dispose()
})

test('quota and probe refresh project their results', async () => {
  const scope = new FakeScope({})
  const controller = new CoralSettingsController(scope, fakeApi({ configured: true }) as never)
  await controller.refreshCredentials()
  await controller.refreshQuota()
  assert.equal(controller.getSnapshot().quota.value?.balance, 12.5)
  await controller.probe()
  assert.equal(controller.getSnapshot().probe.status, 'ok')
  controller.dispose()
})

test('mode and concurrency drafts save as settings and subscription skips the balance', async () => {
  const scope = new FakeScope({})
  const controller = new CoralSettingsController(scope, fakeApi({ configured: true }) as never)
  await controller.refreshCredentials()
  controller.editMode('subscription')
  assert.equal(controller.getSnapshot().mode, 'subscription')
  assert.equal(controller.getSnapshot().modeDirty, true)
  controller.edit('maxConcurrency', '2')
  const report = await controller.save()
  assert.equal(report.result, 'accepted')
  assert.equal(scope.value.mode, 'subscription')
  assert.equal(scope.value.maxConcurrency, 2)
  await controller.refreshQuota()
  assert.equal(controller.getSnapshot().quota.value, undefined)
  controller.edit('maxConcurrency', '999')
  assert.equal(controller.getSnapshot().invalid, true)
  controller.dispose()
})

test('discard drops drafts and the resetModels draft shows every model', async () => {
  const scope = new FakeScope({ modelVisibility: { 'qwen4-35b-a3b': false } })
  const controller = new CoralSettingsController(scope, fakeApi() as never)
  await controller.refreshCatalog()
  controller.toggleModel('qwen4-35b-a3b', true)
  assert.equal(controller.getSnapshot().models.find(model => model.id === 'qwen4-35b-a3b')?.visible, true)
  controller.discard()
  assert.equal(controller.getSnapshot().models.find(model => model.id === 'qwen4-35b-a3b')?.visible, false)
  controller.resetModels()
  assert.equal(controller.getSnapshot().models.every(model => model.visible), true)
  controller.dispose()
})

test('Show all preserves stored and staged model customizations when saved', async () => {
  const id = 'qwen4-35b-a3b'
  const scope = new FakeScope({
    visibleModels: ['deepseek-v4.1-flash-fast'],
    modelNames: { [id]: 'Custom' },
    contextWindowOverrides: { [id]: 65536 },
  })
  const controller = new CoralSettingsController(scope, fakeApi())
  await controller.refreshCatalog()
  controller.editModelName('deepseek-v4.1-flash-fast', 'Fast')
  controller.resetModels()
  assert.equal(controller.getSnapshot().models.every(model => model.visible), true)
  await controller.save()
  assert.equal(scope.value.visibleModels, undefined)
  assert.deepEqual(scope.value.modelNames, { [id]: 'Custom', 'deepseek-v4.1-flash-fast': 'Fast' })
  assert.deepEqual(scope.value.contextWindowOverrides, { [id]: 65536 })
  controller.dispose()
})

test('Show all removes a restrictive allowlist even if every current model is selected', async () => {
  const scope = new FakeScope({ visibleModels: ['deepseek-v4.1-flash-fast', 'qwen4-35b-a3b'] })
  const controller = new CoralSettingsController(scope, fakeApi())
  await controller.refreshCatalog()
  controller.resetModels()
  assert.equal(controller.getSnapshot().dirty, true)
  await controller.save()
  assert.deepEqual(scope.ops, [[{ op: 'unset', path: ['visibleModels'] }]])
  assert.equal(controller.getSnapshot().dirty, false)
  controller.dispose()
})

test('clearApiKey resets quota/probe state and refreshes the catalog', async () => {
  const scope = new FakeScope({})
  const base = fakeApi({ configured: true })
  let modelCalls = 0
  const api = {
    ...base,
    async models() {
      modelCalls += 1
      return base.models()
    },
  }
  const controller = new CoralSettingsController(scope, api as never)
  await controller.refreshCredentials()
  await controller.refreshQuota()
  await controller.probe()
  assert.equal(controller.getSnapshot().quota.value?.balance, 12.5)
  assert.equal(controller.getSnapshot().probe.status, 'ok')
  const beforeClear = modelCalls
  assert.deepEqual(await controller.clearApiKey(), { ok: true })
  assert.equal(controller.getSnapshot().quota.value, undefined)
  assert.equal(controller.getSnapshot().probe.status, 'idle')
  assert.equal(modelCalls, beforeClear + 1)
  controller.dispose()
})

test('apiBase validation rejects malformed and credential-bearing URLs', async () => {
  const scope = new FakeScope({})
  const controller = new CoralSettingsController(scope, fakeApi() as never)
  controller.edit('apiBase', 'http://')
  assert.equal(controller.getSnapshot().apiBase.invalid, 'format')
  controller.edit('apiBase', 'https://user:pass@inference.coralbricks.ai/v1')
  assert.equal(controller.getSnapshot().apiBase.invalid, 'format')
  controller.edit('apiBase', 'https://inference.coralbricks.ai/v1')
  assert.equal(controller.getSnapshot().apiBase.invalid, undefined)
  controller.dispose()
})
