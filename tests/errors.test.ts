import test from 'node:test'
import assert from 'node:assert/strict'
import { parseErrorBody, classifyProviderError, errorFromResponse } from '../src/errors.ts'
import { parseQuota, fetchQuota } from '../src/quota.ts'
import { pickCommandLocale, commandDefinition } from '../src/commands.ts'
import { resolveOptions } from '../src/config.ts'
import { DEFAULT_CONTEXT_WINDOW, type CoralModel } from '../src/models.ts'

const SAMPLE_MODELS: readonly CoralModel[] = [
  { id: 'model-fast', name: 'Model Fast', tier: 'fast', contextWindow: DEFAULT_CONTEXT_WINDOW, inputModalities: ['text'] },
  { id: 'model-std', name: 'Model Standard', tier: 'standard', contextWindow: DEFAULT_CONTEXT_WINDOW, inputModalities: ['text'] },
]

test('parseErrorBody reads the OpenAI error shape and plain text', () => {
  assert.deepEqual(
    parseErrorBody('{"error":{"message":"bad key","type":"auth","code":"invalid_api_key"}}'),
    { code: 'invalid_api_key', message: 'bad key', type: 'auth' },
  )
  assert.deepEqual(parseErrorBody('not json'), { message: 'not json' })
})

test('classifyProviderError maps documented CoralBricks codes', () => {
  assert.equal(classifyProviderError(429, 'insufficient_credits', 'no balance'), 'QUOTA')
  assert.equal(classifyProviderError(429, 'rate_limit_exceeded', 'slow down'), 'RATE_LIMIT')
  assert.equal(classifyProviderError(429, 'concurrency_limit', 'too many'), 'RATE_LIMIT')
  assert.equal(classifyProviderError(404, 'model_not_accepted', 'nope'), 'MODEL_UNSUPPORTED')
  assert.equal(classifyProviderError(404, 'model_retired', 'gone'), 'MODEL_UNSUPPORTED')
  assert.equal(classifyProviderError(401, 'invalid_api_key', 'bad'), 'AUTH')
  assert.equal(classifyProviderError(400, 'context_length_exceeded', 'too long'), 'CONTEXT_WINDOW_EXCEEDED')
  assert.equal(classifyProviderError(502, 'upstream_error', 'upstream'), 'SERVER')
  assert.equal(classifyProviderError(400, 'unsupported_value', 'bad value'), 'INVALID_REQUEST')
  assert.equal(classifyProviderError(402, undefined, 'payment required'), 'QUOTA')
  assert.equal(classifyProviderError(418, undefined, 'teapot'), 'HTTP_418')
})

test('errorFromResponse carries status and retry-after', () => {
  const headers = new Headers({ 'retry-after': '2', 'x-request-id': 'req-1' })
  const error = errorFromResponse(429, '{"error":{"message":"slow","code":"rate_limit_exceeded"}}', headers)
  assert.equal(error.code, 'RATE_LIMIT')
  assert.equal(error.failure.status, 429)
  assert.equal(error.failure.providerRetryAfterMs, 2000)
  assert.equal(error.failure.requestId, 'req-1')
})

test('parseQuota reads the credits object', () => {
  const quota = parseQuota({
    object: 'credits', currency: 'USD', balance: 34.14, balance_cents: 3420, pending_charge_cents: 6,
  }, 123)
  assert.deepEqual(quota, {
    currency: 'USD', balance: 34.14, balanceCents: 3420, pendingChargeCents: 6, fetchedAt: 123,
  })
  assert.throws(() => parseQuota({}))
})

test('fetchQuota calls /v1/quota with the bearer key', async () => {
  const quota = await fetchQuota('https://inference.coralbricks.ai/v1', 'cb_test', {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(input), 'https://inference.coralbricks.ai/v1/quota')
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer cb_test')
      return new Response(JSON.stringify({ object: 'credits', currency: 'USD', balance: 1.5 }), { status: 200 })
    }) as typeof fetch,
  })
  assert.equal(quota.balance, 1.5)
})

test('pickCommandLocale follows config then LC_ALL/LANG', () => {
  assert.equal(pickCommandLocale('en', { LANG: 'zh_CN.UTF-8' }), 'en')
  assert.equal(pickCommandLocale(undefined, { LC_ALL: 'en_US.UTF-8' }), 'en')
  assert.equal(pickCommandLocale(undefined, { LANG: 'zh_CN.UTF-8' }), 'zh')
  assert.equal(pickCommandLocale(undefined, {}), 'zh')
})

test('command reports balance and model counts', async () => {
  const command = commandDefinition({
    options: () => resolveOptions({ visibleModels: ['model-fast'] }),
    getQuota: async () => ({ currency: 'USD', balance: 12.5, fetchedAt: 1 }),
    listModels: async () => SAMPLE_MODELS,
    getLocale: () => 'en',
  })
  const result = await command.handler({ rawInput: '' } as never)
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /Prepaid balance: \$12\.50/)
  assert.match(result.text ?? '', /Models: 2 in the catalog, 1 shown/)
})

test('command reports subscription mode without querying the balance', async () => {
  let quotaCalled = false
  const command = commandDefinition({
    options: () => resolveOptions({ mode: 'subscription' }),
    getQuota: async () => { quotaCalled = true; return { currency: 'USD', balance: 0, fetchedAt: 1 } },
    listModels: async () => SAMPLE_MODELS,
    getLocale: () => 'en',
  })
  const result = await command.handler({ rawInput: '' } as never)
  assert.equal(result.kind, 'success')
  assert.equal(quotaCalled, false)
  assert.match(result.text ?? '', /Mode: Subscription/)
  assert.match(result.text ?? '', /prepaid balance does not apply/)
  assert.match(result.text ?? '', /Models: 2 in the catalog, 2 shown/)
})

test('command reports a quota failure as an error result', async () => {
  const command = commandDefinition({
    options: () => resolveOptions({}),
    getQuota: async () => { throw new Error('HTTP 401') },
    listModels: async () => SAMPLE_MODELS,
    getLocale: () => 'en',
  })
  const result = await command.handler({ rawInput: '' } as never)
  assert.equal(result.kind, 'error')
  assert.match(result.text ?? '', /HTTP 401/)
})
