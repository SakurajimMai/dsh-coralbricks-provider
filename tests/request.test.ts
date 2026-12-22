import test from 'node:test'
import assert from 'node:assert/strict'
import { buildChatBody, normalizeToolParameters } from '../src/request.ts'
import { DEFAULT_CONTEXT_WINDOW, type CoralModel } from '../src/models.ts'
import { resolveOptions } from '../src/config.ts'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

const model: CoralModel = {
  id: 'sample-fast',
  name: 'Sample Fast',
  tier: 'fast',
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  maxOutputTokens: 393_216,
  inputModalities: ['text', 'image'],
  reasoning: { efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'none', mandatory: false },
}

function options(overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'coralbricks',
    model: model.id,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    ...overrides,
  }
}

test('buildChatBody sets the streaming OpenAI request shape', async () => {
  const body = await buildChatBody({
    options: options({ system: 'be helpful', sessionId: 'session-1' as never }),
    model,
    resolved: resolveOptions({}),
  })
  assert.equal(body.model, model.id)
  assert.equal(body.stream, true)
  assert.deepEqual(body.stream_options, { include_usage: true })
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'be helpful' },
    { role: 'user', content: 'hi' },
  ])
  assert.equal('max_tokens' in body, false)
  assert.equal(body.prompt_cache_key, 'session-1')
  assert.equal(body.reasoning_effort, undefined)
})

test('prompt_cache_key can be disabled and reasoning_effort is forwarded', async () => {
  const body = await buildChatBody({
    options: options({ sessionId: 'session-1' as never, reasoningEffort: 'high' as never, temperature: 0.7 }),
    model,
    resolved: resolveOptions({ promptCacheKey: false }),
  })
  assert.equal(body.prompt_cache_key, undefined)
  assert.equal(body.reasoning_effort, 'high')
  assert.equal(body.temperature, 0.7)
})

test('maxOutputTokens is an optional cap and the field is omitted by default', async () => {
  const capped = await buildChatBody({ options: options(), model, resolved: resolveOptions({ maxOutputTokens: 4096 }) })
  assert.equal(capped.max_tokens, 4096)
  const omitted = await buildChatBody({ options: options(), model, resolved: resolveOptions({ maxOutputTokens: 0 }) })
  assert.equal('max_tokens' in omitted, false)
  const caller = await buildChatBody({
    options: options({ maxTokens: 512 }),
    model,
    resolved: resolveOptions({ maxOutputTokens: 4096 }),
  })
  assert.equal(caller.max_tokens, 512)
  const cappedByModel = await buildChatBody({
    options: options({ maxTokens: 999_999 }),
    model,
    resolved: resolveOptions({}),
  })
  assert.equal(cappedByModel.max_tokens, 393_216)
})

test('tools are forwarded with object-rooted schemas', async () => {
  const body = await buildChatBody({
    options: options({
      tools: [
        { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
        { name: 'broken', description: 'No type', parameters: { properties: { a: { type: 'string' } } } },
      ],
    }),
    model,
    resolved: resolveOptions({}),
  })
  const tools = body.tools as Array<{ function: { name: string; parameters: Record<string, unknown> } }>
  assert.equal(tools.length, 2)
  assert.equal(tools[0]!.function.parameters.type, 'object')
  assert.equal(tools[1]!.function.parameters.type, 'object')
})

test('normalizeToolParameters repairs missing and non-object roots', () => {
  assert.equal(normalizeToolParameters({ type: 'object', properties: {} }).type, 'object')
  assert.equal(normalizeToolParameters({ properties: {} }).type, 'object')
  const weird = normalizeToolParameters({ $ref: '#/defs/x', description: 'd' })
  assert.equal(weird.type, 'object')
  assert.equal(weird.description, 'd')
})
