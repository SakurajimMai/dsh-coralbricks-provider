/**
 * CoralBricks model catalog types and pure projection helpers (display name,
 * visibility, context window, output budget, badges) shared by the adapter,
 * the settings page and the tests.
 *
 * Models, capabilities and prices come exclusively from the live
 * `GET /v1/models` endpoint and its per-scope cache; no model list or price
 * table is hardcoded here.
 *
 * @module dsh-coralbricks-provider/models
 */

import type { LlmModelBadge, LlmModelInfo, ModelModality } from '@deepseek-ai/dsh-llm'
import { MAX_OUTPUT_TOKEN_LIMIT, OMIT_OUTPUT_TOKENS } from './limits.ts'

/** Serving tier a model slug belongs to. */
export type ModelTier = 'fast' | 'standard' | 'value'

/** Per-1M-token rates reported by the live catalog, in USD. */
export interface ModelPricing {
  inputPerM: number
  cacheReadPerM: number
  outputPerM: number
}

/** Reasoning settings a model accepts. */
export interface ModelReasoning {
  /** Effort values accepted by `reasoning_effort`, least to greatest. */
  efforts: readonly string[]
  /** Effort the server uses when the request sets none. */
  defaultEffort?: string
  /** True when reasoning cannot be turned off. */
  mandatory?: boolean
}

/** One catalog model as this plugin projects it. */
export interface CoralModel {
  id: string
  name: string
  tier: ModelTier
  contextWindow: number
  maxOutputTokens?: number
  inputModalities: readonly ModelModality[]
  reasoning?: ModelReasoning
  pricing?: ModelPricing
  /** True when the row came from the live `/v1/models` answer. */
  live?: boolean
}

/** Fallback context window when a live row or unlisted model omits `context_length`. */
export const DEFAULT_CONTEXT_WINDOW = 1_048_576

/** Derive the serving tier from a model's display name. */
export function tierOf(name: string): ModelTier {
  const lower = name.toLowerCase()
  if (lower.endsWith(' fast')) return 'fast'
  if (lower.endsWith(' value')) return 'value'
  return 'standard'
}

const TIER_ORDER: Record<ModelTier, number> = { fast: 0, standard: 1, value: 2 }

/** Sort order: Fast, Standard, Value, then display name. */
export function compareModels(a: CoralModel, b: CoralModel): number {
  const byTier = TIER_ORDER[a.tier] - TIER_ORDER[b.tier]
  if (byTier !== 0) return byTier
  return a.name.localeCompare(b.name)
}

/** Selector badge for a model's tier. */
export function modelBadge(model: CoralModel): LlmModelBadge {
  switch (model.tier) {
    case 'fast': return { text: 'Fast', tone: 'info' }
    case 'value': return { text: 'Value', tone: 'success' }
    default: return { text: 'Standard', tone: 'neutral' }
  }
}

/** Whether a model is listed in pickers under the current visibility settings. */
export function modelIsVisible(
  model: CoralModel,
  visibility: Record<string, boolean>,
  visibleModels: readonly string[] | undefined,
): boolean {
  const explicit = visibility[model.id]
  if (explicit !== undefined) return explicit
  if (visibleModels !== undefined && visibleModels.length > 0) return visibleModels.includes(model.id)
  return true
}

/** Effective display name (custom override, else catalog name). */
export function effectiveModelName(model: CoralModel, names: Record<string, string>): string {
  const custom = names[model.id]
  return custom !== undefined && custom.trim() !== '' ? custom : model.name
}

/** Effective context window: per-model override, global override, else catalog. */
export function effectiveContextWindow(
  model: CoralModel,
  contextWindow: number | undefined,
  overrides: Record<string, number>,
): number {
  return overrides[model.id] ?? contextWindow ?? model.contextWindow
}

/**
 * Effective per-request output budget, or `undefined` when the field should
 * be omitted from the request body.
 *
 * By default the field is omitted so the gateway applies the model's own
 * default output budget and fits it to the room the prompt leaves. A positive
 * `maxOutputTokens` setting caps the budget below the model's reported
 * ceiling; `0` also omits the field.
 */
export function effectiveMaxOutputTokens(
  model: CoralModel,
  maxOutputTokens: number | undefined,
): number | undefined {
  if (maxOutputTokens === undefined || maxOutputTokens === OMIT_OUTPUT_TOKENS) return undefined
  const ceiling = Math.min(model.maxOutputTokens ?? MAX_OUTPUT_TOKEN_LIMIT, MAX_OUTPUT_TOKEN_LIMIT)
  return Math.min(maxOutputTokens, ceiling)
}

/** Project one catalog model into the harness catalog entry. */
export function toModelInfo(
  provider: string,
  model: CoralModel,
  config: {
    modelNames: Record<string, string>
    modelVisibility: Record<string, boolean>
    visibleModels?: readonly string[]
  },
): LlmModelInfo | undefined {
  if (!modelIsVisible(model, config.modelVisibility, config.visibleModels)) return undefined
  const description = model.pricing === undefined
    ? `CoralBricks ${model.tier} tier`
    : `CoralBricks ${model.tier} tier · $${model.pricing.inputPerM} in / $${model.pricing.outputPerM} out per 1M tokens`
  return {
    provider,
    id: model.id,
    name: effectiveModelName(model, config.modelNames),
    description,
    inputModalities: model.inputModalities,
    badge: modelBadge(model),
  }
}
