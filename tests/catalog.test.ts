import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ModelCatalog } from '../src/catalog.ts'
import { resolveOptions } from '../src/config.ts'

async function tempCachePath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'coral-catalog-'))
  return join(dir, 'models-cache.json')
}

test('without a key the public live catalog is fetched and returns empty if gateway lists none', async () => {
  const cachePath = await tempCachePath()
  let fetched = 0
  let sawAuthorization = false
  const catalog = new ModelCatalog({
    options: () => resolveOptions({ modelsCachePath: cachePath }),
    resolveApiKey: async () => undefined,
    fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
      fetched += 1
      sawAuthorization = new Headers(init?.headers).has('authorization')
      return new Response('{"data":[]}', { status: 200 })
    }) as typeof fetch,
  })
  const models = await catalog.list()
  assert.equal(fetched, 1)
  assert.equal(sawAuthorization, false)
  assert.deepEqual(models, [])
  assert.equal(catalog.get('any-model'), undefined)
})

test('with a key the live catalog replaces the snapshot and is cached on disk', async () => {
  const cachePath = await tempCachePath()
  const catalog = new ModelCatalog({
    options: () => resolveOptions({ modelsCachePath: cachePath }),
    resolveApiKey: async () => 'cb_test',
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      assert.match(String(input), /\/v1\/models$/)
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer cb_test')
      return new Response(JSON.stringify({
        object: 'list',
        data: [
          { id: 'coralbricks/deepseek-v4.1-flash-fast', name: 'DeepSeek V4.1 Flash Fast', type: 'chat', context_length: 1_048_576, max_output_tokens: 393_216, input_modalities: ['text', 'image'], capabilities: { reasoning: true }, pricing: { input: '0.45', output: '1.80', cached_input: '0.009' } },
          { id: 'coralbricks/whisper-large-v3-turbo', type: 'transcription' },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch,
  })
  const models = await catalog.list()
  assert.deepEqual(models.map(model => model.id), ['deepseek-v4.1-flash-fast'])
  assert.deepEqual(models[0]?.inputModalities, ['text', 'image'])
  assert.equal(models[0]?.maxOutputTokens, 393_216)
  assert.equal(models[0]?.pricing?.inputPerM, 0.45)
  const files = await readdir(join(cachePath, '..'))
  const cacheFile = files.find(file => /^models-cache\.[0-9a-f]{16}\.json$/.test(file))
  assert.ok(cacheFile)
  const file = JSON.parse(await readFile(join(cachePath, '..', cacheFile), 'utf8')) as { version: number; scope: string; models: unknown[] }
  assert.equal(file.version, 2)
  assert.match(file.scope, /^key:[0-9a-f]{64}$/)
  assert.equal(file.models.length, 1)
})

test('different API keys never reuse one another\'s enabled-model catalog', async () => {
  const cachePath = await tempCachePath()
  let key = 'cb_subscription_a'
  const requests: string[] = []
  const catalog = new ModelCatalog({
    options: () => resolveOptions({ modelsCachePath: cachePath }),
    resolveApiKey: async () => key,
    fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get('authorization') ?? ''
      requests.push(authorization)
      const id = authorization === 'Bearer cb_subscription_a'
        ? 'coralbricks/deepseek-v4.1-flash-value'
        : 'coralbricks/qwen4-35b-a3b-value'
      return new Response(JSON.stringify({ data: [{ id, type: 'chat', name: id, endpoints: ['chat/completions'] }] }), { status: 200 })
    }) as typeof fetch,
  })

  const first = await catalog.list()
  assert.deepEqual(first.map(model => model.id), ['deepseek-v4.1-flash-value'])
  key = 'cb_subscription_b'
  const second = await catalog.list()
  assert.deepEqual(second.map(model => model.id), ['qwen4-35b-a3b-value'])
  key = 'cb_subscription_a'
  const firstAgain = await catalog.list()
  assert.deepEqual(firstAgain.map(model => model.id), ['deepseek-v4.1-flash-value'])
  assert.equal(requests.length, 2)

  const files = await readdir(join(cachePath, '..'))
  assert.equal(files.filter(file => /^models-cache\.[0-9a-f]{16}\.json$/.test(file)).length, 2)
  for (const file of files.filter(file => file.startsWith('models-cache.'))) {
    const text = await readFile(join(cachePath, '..', file), 'utf8')
    assert.equal(text.includes('cb_subscription_a'), false)
    assert.equal(text.includes('cb_subscription_b'), false)
  }
})

test('a failed live fetch with no cache returns empty instead of mock models', async () => {
  const cachePath = await tempCachePath()
  const catalog = new ModelCatalog({
    options: () => resolveOptions({ modelsCachePath: cachePath }),
    resolveApiKey: async () => 'cb_test',
    fetch: (async () => new Response('boom', { status: 500 })) as typeof fetch,
  })
  const models = await catalog.list()
  assert.deepEqual(models, [])
})

test('restart restores the correct disk catalog, including stale offline fallback and expiry', async () => {
  const modelsCachePath = await tempCachePath()
  let now = 1000, calls = 0
  const open = () => new ModelCatalog({
    options: () => resolveOptions({ modelsCachePath }), resolveApiKey: async () => 'cb_restart', now: () => now,
    fetch: async () => {
      if (++calls > 1) throw new Error('offline')
      return Response.json({ data: [{ id: 'only-here', endpoints: ['/v1/chat/completions'] }] })
    },
  })
  assert.equal((await open().list())[0]?.id, 'only-here')
  assert.equal((await open().list())[0]?.id, 'only-here')
  assert.equal(calls, 1)
  now += 700_000
  const offline = open()
  assert.equal((await offline.list())[0]?.id, 'only-here')
  assert.equal(calls, 2)
  now += 86_400_000
  assert.deepEqual(await offline.list(), [])
})

test('same key isolates parallel gateway reads and honors an empty authorized list', async () => {
  const modelsCachePath = await tempCachePath()
  let apiBase = 'https://a.example/v1'
  let release!: (response: Response) => void, notify!: () => void
  const pending = new Promise<Response>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { notify = resolve })
  const catalog = new ModelCatalog({
    options: () => resolveOptions({ apiBase, modelsCachePath }), resolveApiKey: async () => 'cb_shared',
    fetch: async url => {
      if (String(url).includes('a.example')) { notify(); return pending }
      return Response.json({ data: [] })
    },
  })
  const first = catalog.list()
  await started
  apiBase = 'https://b.example/v1'
  const second = catalog.list()
  release(Response.json({ data: [{ id: 'only-a' }] }))
  assert.equal((await first)[0]?.id, 'only-a')
  assert.deepEqual(await second, [])
  assert.deepEqual(await catalog.list(), [])
})

test('live catalog keeps numeric zero pricing and notifies onChange when updated', async () => {
  const modelsCachePath = await tempCachePath()
  let now = 1_000_000
  let step = 0
  let changes = 0
  const catalog = new ModelCatalog({
    options: () => resolveOptions({ modelsCachePath }),
    resolveApiKey: async () => 'cb_live',
    now: () => now,
    onChange: () => { changes += 1 },
    fetch: async () => {
      step += 1
      return Response.json({
        data: step === 1
          ? [{ id: 'coralbricks/free-model', pricing: { input: 0, cached_input: 0, output: 0 } }]
          : [{ id: 'coralbricks/free-model', pricing: { input: 0, cached_input: 0, output: 0 } }, { id: 'coralbricks/new-model' }],
      })
    },
  })
  const first = await catalog.list()
  assert.deepEqual(first[0]?.pricing, { inputPerM: 0, cacheReadPerM: 0, outputPerM: 0 })
  assert.equal(changes, 0)
  now += 700_000
  const second = await catalog.list()
  assert.equal(second.length, 2)
  assert.equal(changes, 1)
})
