import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CoralBricksAdapter, ModelCatalog, resolveOptions, providerNameFor } from '../src/index.ts'

const encoder = new TextEncoder()

async function makeAdapter(mode: 'api' | 'subscription') {
  const cachePath = join(await mkdtemp(join(tmpdir(), 'coral-mode-')), 'cache.json')
  let active = 0
  let maxActive = 0
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url.endsWith('/models')) {
      return new Response(JSON.stringify({
        object: 'list',
        data: [{ id: 'deepseek-v4.1-flash-fast', name: 'DeepSeek V4.1 Flash Fast', context_length: 1_048_576 }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise(resolve => setTimeout(resolve, 15))
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(
          'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n'
          + 'data: [DONE]\n\n',
        ))
        active -= 1
        controller.close()
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  const options = () => resolveOptions({
    apiBase: 'http://mock.test/v1',
    apiKey: 'cb_test',
    modelsCachePath: cachePath,
    mode,
  })
  const accounts = () => [
    { id: 'default', route: 'coralbricks', apiKey: 'cb_test', apiKeyEnv: 'CORAL_API_KEY', mode },
  ]
  const catalog = new ModelCatalog({ options, resolveApiKey: async () => 'cb_test', fetch: fetchImpl })
  const adapter = new CoralBricksAdapter({
    options,
    accounts,
    resolveAccountKey: async () => 'cb_test',
    catalog,
    fetch: fetchImpl,
  })
  return { adapter, getMaxActive: () => maxActive }
}

async function runOne(adapter: CoralBricksAdapter): Promise<void> {
  for await (const chunk of adapter.stream({
    provider: 'coralbricks',
    model: 'deepseek-v4.1-flash-fast',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  })) {
    void chunk
  }
}

test('subscription mode serializes concurrent requests to one lane', async () => {
  const { adapter, getMaxActive } = await makeAdapter('subscription')
  await Promise.all([runOne(adapter), runOne(adapter), runOne(adapter)])
  assert.equal(getMaxActive(), 1)
})

test('api mode lets concurrent requests overlap', async () => {
  const { adapter, getMaxActive } = await makeAdapter('api')
  await Promise.all([runOne(adapter), runOne(adapter), runOne(adapter)])
  assert.equal(getMaxActive(), 3)
})

test('provider name reflects the billing mode', () => {
  assert.equal(providerNameFor('api'), 'Coral Bricks (API)')
  assert.equal(providerNameFor('subscription'), 'Coral Bricks (Subscription)')
})

test('resolveOptions defaults to api mode and accepts a concurrency override', () => {
  const api = resolveOptions({})
  assert.equal(api.mode, 'api')
  assert.equal(api.maxConcurrency, undefined)
  const subscription = resolveOptions({ mode: 'subscription', maxConcurrency: 2 })
  assert.equal(subscription.mode, 'subscription')
  assert.equal(subscription.maxConcurrency, 2)
})

test('subscription mode rejects the prepaid balance query on the Host remote', async () => {
  const { CoralBricksRemoteService } = await import('../src/remote.ts')
  type Service = InstanceType<typeof CoralBricksRemoteService>
  let calls = 0
  const receiver = Object.create(CoralBricksRemoteService.prototype) as Service
  Object.defineProperty(receiver, 'deps', {
    value: {
      options: () => resolveOptions({ mode: 'subscription' }),
      accountFor: () => ({ id: 'default', route: 'coralbricks', apiKeyEnv: 'CORAL_API_KEY', mode: 'subscription' as const }),
      quotaFor: () => { calls++; throw new Error('unexpected network call') },
    },
  })
  await assert.rejects(receiver.quota(), /no prepaid balance/)
  assert.equal(calls, 0)
})
