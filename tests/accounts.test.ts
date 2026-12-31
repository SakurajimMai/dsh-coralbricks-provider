import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_ACCOUNT_ID,
  DEFAULT_ROUTE,
  MAX_ACCOUNTS,
  accountForRoute,
  accountIdForRoute,
  CoralBricksAdapter,
  ModelCatalog,
  resolveAccounts,
  resolveOptions,
  routeForAccountId,
  sameRoutes,
} from '../src/index.ts'
import type { CoralAccount } from '../src/index.ts'

const encoder = new TextEncoder()

test('route <-> account id mapping round-trips and rejects foreign routes', () => {
  assert.equal(routeForAccountId(DEFAULT_ACCOUNT_ID), 'coralbricks')
  assert.equal(routeForAccountId('coding'), 'coralbricks-coding')
  assert.equal(accountIdForRoute('coralbricks'), DEFAULT_ACCOUNT_ID)
  assert.equal(accountIdForRoute('coralbricks-coding'), 'coding')
  assert.equal(accountIdForRoute('coralbricks-'), undefined)
  assert.equal(accountIdForRoute('other'), undefined)
})

test('resolveAccounts keeps the default account and appends valid extras', () => {
  const accounts = resolveAccounts({
    mode: 'subscription',
    accounts: {

      personal: { label: 'Personal Unlimited', mode: 'subscription', apiKeyEnv: 'CORAL_PERSONAL' },
      coding: { label: 'Coding Agent Plan', mode: 'subscription' },
      'bad id!': { label: 'dropped' },
      empty: 'not an object',
    },
  } as never)
  assert.equal(accounts.length, 3)
  assert.equal(accounts[0]!.id, DEFAULT_ACCOUNT_ID)
  assert.equal(accounts[0]!.route, DEFAULT_ROUTE)
  assert.equal(accounts[0]!.mode, 'subscription')
  assert.equal(accounts[0]!.apiKeyEnv, 'CORAL_API_KEY')
  assert.equal(accounts[1]!.route, 'coralbricks-personal')
  assert.equal(accounts[1]!.apiKeyEnv, 'CORAL_PERSONAL')
  assert.equal(accounts[1]!.label, 'Personal Unlimited')
  assert.equal(accounts[2]!.apiKeyEnv, 'CORAL_API_KEY_CODING')
  assert.equal(accounts[2]!.label, 'Coding Agent Plan')
})

test('resolveAccounts caps the account count', () => {
  const dict: Record<string, object> = {}
  for (let index = 0; index < 30; index += 1) dict[`acct${index}`] = { mode: 'api' }
  const accounts = resolveAccounts({ accounts: dict })
  assert.equal(accounts.length, MAX_ACCOUNTS)
})

test('sameRoutes detects fact-level changes', () => {
  const base: readonly CoralAccount[] = [
    { id: 'default', route: 'coralbricks', apiKeyEnv: 'CORAL_API_KEY', mode: 'api' },
    { id: 'coding', route: 'coralbricks-coding', apiKeyEnv: 'CORAL_CODING_API_KEY', mode: 'subscription', label: 'Coding Agent Plan' },
  ]
  assert.equal(sameRoutes(base, [...base]), true)
  assert.equal(sameRoutes(base, [base[0]!]), false)
  assert.equal(sameRoutes(base, [base[0]!, { ...base[1]!, label: 'renamed' }]), false)
  assert.equal(sameRoutes(base, [base[0]!, { ...base[1]!, apiKeyEnv: 'OTHER' }]), false)
})

function account(id: string, route: string, key: string, mode: 'api' | 'subscription', label?: string): CoralAccount {
  return { id, route, apiKey: key, apiKeyEnv: key.toUpperCase(), mode, ...(label === undefined ? {} : { label }) }
}

async function makeMultiAdapter() {
  const cachePath = join(await mkdtemp(join(tmpdir(), 'coral-accounts-')), 'cache.json')
  const seenKeys: string[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = init?.headers instanceof Headers
      ? init.headers
      : new Headers(init?.headers as HeadersInit | undefined)
    const auth = headers.get('authorization') ?? ''
    const key = auth.replace(/^Bearer /, '')
    if (url.endsWith('/models')) {
      // Each key sees a different enabled subset.
      const ids = key === 'cb_personal'
        ? ['deepseek-v4.1-flash-value']
        : key === 'cb_coding'
          ? ['deepseek-v4.1-flash-fast']
          : ['deepseek-v4.1-flash']
      return new Response(JSON.stringify({
        object: 'list',
        data: ids.map(id => ({ id, name: id, context_length: 1_048_576 })),
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    seenKeys.push(key)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(
          'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n'
          + 'data: [DONE]\n\n',
        ))
        controller.close()
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  const options = () => resolveOptions({ apiBase: 'http://mock.test/v1', modelsCachePath: cachePath })
  const accounts = (): readonly CoralAccount[] => [
    account('default', 'coralbricks', 'cb_default', 'api'),
    account('personal', 'coralbricks-personal', 'cb_personal', 'subscription', 'Personal Unlimited'),
    account('coding', 'coralbricks-coding', 'cb_coding', 'subscription', 'Coding Agent Plan'),
  ]
  const catalog = new ModelCatalog({ options, resolveApiKey: async () => 'cb_default', fetch: fetchImpl })
  const adapter = new CoralBricksAdapter({
    options,
    accounts,
    resolveAccountKey: async entry => entry.apiKey,
    catalog,
    fetch: fetchImpl,
  })
  return { adapter, seenKeys }
}

test('adapter serves a distinct catalog per account route', async () => {
  const { adapter } = await makeMultiAdapter()
  const personal = await adapter.listModels('coralbricks-personal')
  const coding = await adapter.listModels('coralbricks-coding')
  assert.deepEqual(personal.map(model => model.id), ['deepseek-v4.1-flash-value'])
  assert.deepEqual(coding.map(model => model.id), ['deepseek-v4.1-flash-fast'])
  assert.equal(adapter.providerInfo('coralbricks-personal').name, 'Coral Bricks · Personal Unlimited')
  assert.match(adapter.providerInfo('coralbricks-coding').name, /Coding Agent Plan/)
  assert.equal(accountForRoute((await import('../src/accounts.ts')).resolveAccounts({}), 'coralbricks')?.id, 'default')
})

test('adapter streams each route with its own key', async () => {
  const { adapter, seenKeys } = await makeMultiAdapter()
  const run = (provider: string, model: string): Promise<void> => (async () => {
    for await (const chunk of adapter.stream({
      provider,
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })) {
      void chunk
    }
  })()
  await Promise.all([run('coralbricks', 'deepseek-v4.1-flash'), run('coralbricks-personal', 'deepseek-v4.1-flash-value')])
  assert.ok(seenKeys.includes('cb_default'))
  assert.ok(seenKeys.includes('cb_personal'))
  assert.equal(seenKeys.includes('cb_coding'), false)
})

test('a removed account route fails with a clear error', async () => {
  const { adapter } = await makeMultiAdapter()
  await assert.rejects(
    adapter.listModels('coralbricks-gone'),
    /is not configured/,
  )
  await assert.rejects(
    async () => {
      for await (const chunk of adapter.stream({
        provider: 'coralbricks-gone',
        model: 'x',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      })) {
        void chunk
      }
    },
    /is not configured/,
  )
})
