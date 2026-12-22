import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CONTEXT_WINDOW,
  tierOf,
  compareModels,
  modelIsVisible,
  effectiveModelName,
  effectiveContextWindow,
  effectiveMaxOutputTokens,
  toModelInfo,
  type CoralModel,
} from '../src/models.ts'
import { mergeLiveCatalog } from '../src/catalog.ts'

const FAST_MODEL: CoralModel = {
  id: 'sample-fast',
  name: 'Sample Model Fast',
  tier: 'fast',
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  maxOutputTokens: 393_216,
  inputModalities: ['text', 'image'],
  reasoning: { efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'none', mandatory: false },
  pricing: { inputPerM: 0.45, cacheReadPerM: 0.009, outputPerM: 1.8 },
  live: true,
}

const STANDARD_MODEL: CoralModel = {
  id: 'sample-standard',
  name: 'Sample Model Standard',
  tier: 'standard',
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  maxOutputTokens: 131_072,
  inputModalities: ['text'],
  live: true,
}

const VALUE_MODEL: CoralModel = {
  id: 'sample-value',
  name: 'Sample Model Value',
  tier: 'value',
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  inputModalities: ['text'],
  live: true,
}

test('tierOf derives the serving tier from the display name', () => {
  assert.equal(tierOf('Model A Fast'), 'fast')
  assert.equal(tierOf('Model A Value'), 'value')
  assert.equal(tierOf('Model A Standard'), 'standard')
  assert.equal(tierOf('Model B'), 'standard')
})

test('compareModels orders Fast, Standard, Value', () => {
  const sorted = [VALUE_MODEL, STANDARD_MODEL, FAST_MODEL].sort(compareModels)
  assert.deepEqual(sorted.map(model => model.tier), ['fast', 'standard', 'value'])
})

test('visibility honours explicit overrides then the allowlist', () => {
  assert.equal(modelIsVisible(FAST_MODEL, {}, undefined), true)
  assert.equal(modelIsVisible(FAST_MODEL, {}, ['other']), false)
  assert.equal(modelIsVisible(FAST_MODEL, {}, [FAST_MODEL.id]), true)
  assert.equal(modelIsVisible(FAST_MODEL, { [FAST_MODEL.id]: false }, [FAST_MODEL.id]), false)
  assert.equal(modelIsVisible(FAST_MODEL, { [FAST_MODEL.id]: true }, []), true)
})

test('name, context and output helpers apply overrides', () => {
  assert.equal(effectiveModelName(FAST_MODEL, {}), FAST_MODEL.name)
  assert.equal(effectiveModelName(FAST_MODEL, { [FAST_MODEL.id]: 'My Model' }), 'My Model')
  assert.equal(effectiveContextWindow(FAST_MODEL, undefined, {}), FAST_MODEL.contextWindow)
  assert.equal(effectiveContextWindow(FAST_MODEL, 32_000, {}), 32_000)
  assert.equal(effectiveContextWindow(FAST_MODEL, 32_000, { [FAST_MODEL.id]: 65_536 }), 65_536)
  assert.equal(effectiveMaxOutputTokens(FAST_MODEL, undefined), undefined)
  assert.equal(effectiveMaxOutputTokens(FAST_MODEL, 8_000), 8_000)
  assert.equal(effectiveMaxOutputTokens(FAST_MODEL, 0), undefined)
  assert.equal(effectiveMaxOutputTokens(FAST_MODEL, 999_999), 393_216)
  assert.equal(effectiveMaxOutputTokens(STANDARD_MODEL, 999_999), 131_072)
})

test('toModelInfo carries badge, description and configured name', () => {
  const info = toModelInfo('coralbricks', FAST_MODEL, {
    modelNames: { [FAST_MODEL.id]: 'Fast One' },
    modelVisibility: {},
  })
  assert.ok(info !== undefined)
  assert.equal(info.provider, 'coralbricks')
  assert.equal(info.name, 'Fast One')
  assert.equal(info.badge?.text, 'Fast')
  assert.deepEqual(info.inputModalities, ['text', 'image'])
  assert.match(info.description ?? '', /\$0\.45/)
  const unpriced = toModelInfo('coralbricks', STANDARD_MODEL, { modelNames: {}, modelVisibility: {} })
  assert.equal(unpriced?.description, 'CoralBricks standard tier')
  assert.equal(toModelInfo('coralbricks', FAST_MODEL, { modelNames: {}, modelVisibility: { [FAST_MODEL.id]: false } }), undefined)
})

test('mergeLiveCatalog keeps chat rows, drops non-chat/retired rows and parses capabilities', () => {
  const merged = mergeLiveCatalog([
    {
      id: 'model-fast',
      name: 'Model Fast',
      context_length: 1_048_576,
      max_output_tokens: 65_536,
      supports_image_input: false,
      supports_reasoning: true,
      reasoning: { supported_efforts: ['low', 'high', 'max'], default_effort: 'none', mandatory: false },
      pricing: { input: 0.45, cached_input: 0.009, output: 1.8 },
    },
    { id: 'whisper-large-v3-turbo', type: 'transcription' },
    { id: 'clef-2', type: 'decision' },
    { id: 'old-model', lifecycle: { status: 'retired' } },
    { id: 'brand-new-chat', name: 'Brand New Chat Fast', context_length: 128_000 },
  ])
  assert.deepEqual(merged.map(model => model.id), ['brand-new-chat', 'model-fast'])
  const flash = merged.find(model => model.id === 'model-fast')!
  assert.equal(flash.live, true)
  assert.equal(flash.inputModalities.includes('image'), false)
  assert.equal(flash.maxOutputTokens, 65_536)
  assert.equal(flash.pricing?.inputPerM, 0.45)
  assert.deepEqual(flash.reasoning?.efforts, ['none', 'low', 'high', 'max'])
  assert.equal(flash.reasoning?.defaultEffort, 'none')
  const fresh = merged.find(model => model.id === 'brand-new-chat')!
  assert.equal(fresh.tier, 'fast')
  assert.equal(fresh.contextWindow, 128_000)
  assert.equal(fresh.pricing, undefined)
})

test('mergeLiveCatalog normalizes the public namespaced ids and reads contract v2 fields', () => {
  const merged = mergeLiveCatalog([{
    id: 'coralbricks/model-alpha-fast',
    object: 'model',
    name: 'Model Alpha Fast',
    type: 'chat',
    context_length: 1_048_576,
    max_output_tokens: 393_216,
    endpoints: ['chat/completions'],
    input_modalities: ['text', 'image'],
    capabilities: { streaming: true, tools: true, reasoning: true },
    pricing: { currency: 'USD', unit: 'per_1m_tokens', input: '0.45', output: '1.80', cached_input: '0.009' },
    lifecycle: { status: 'active' },
  }])
  assert.equal(merged.length, 1)
  const model = merged[0]!
  assert.equal(model.id, 'model-alpha-fast')
  assert.equal(model.name, 'Model Alpha Fast')
  assert.equal(model.maxOutputTokens, 393_216)
  assert.deepEqual(model.inputModalities, ['text', 'image'])
  assert.deepEqual(model.reasoning?.efforts, ['none', 'low', 'high', 'max'])
  assert.equal(model.reasoning?.defaultEffort, undefined)
  assert.deepEqual(model.pricing, { inputPerM: 0.45, outputPerM: 1.8, cacheReadPerM: 0.009 })
})

test('mergeLiveCatalog offers the documented disable effort as the lowest level', () => {
  const merged = mergeLiveCatalog([
    {
      id: 'model-beta',
      supports_reasoning: true,
      reasoning: {
        supported_efforts: ['low', 'high', 'max'],
        default_effort: 'none',
        mandatory: false,
        disable: { reasoning_effort: 'none' },
      },
    },
  ])
  assert.deepEqual(merged[0]!.reasoning?.efforts, ['none', 'low', 'high', 'max'])
  assert.equal(merged[0]!.reasoning?.defaultEffort, 'none')
})
