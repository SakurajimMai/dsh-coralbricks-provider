/**
 * Request-body construction for CoralBricks' OpenAI-compatible Chat
 * Completions endpoint.
 *
 * @module dsh-coralbricks-provider/request
 */

import type { GenerateOptions, ToolSchema } from '@deepseek-ai/dsh-llm'
import type { CoralModel } from './models.ts'
import { effectiveMaxOutputTokens } from './models.ts'
import { MAX_OUTPUT_TOKEN_LIMIT } from './limits.ts'
import type { ResolvedOptions } from './config.ts'
import { messagesToOpenAI, systemTextOf, type ReadRequestImage } from './messages.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Normalize one tool's parameters schema to an object-rooted JSON Schema.
 * CoralBricks forwards the OpenAI requirement that every function schema's
 * root is `type: "object"`, so a schema declared without one (a third-party
 * plugin or an MCP server) is repaired instead of failing the whole turn.
 */
export function normalizeToolParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(parameters)) return { type: 'object', properties: {} }
  if (parameters.type === 'object') return parameters
  if (parameters.type === undefined
    && (isRecord(parameters.properties) || Array.isArray(parameters.required) || parameters.additionalProperties !== undefined)) {
    return { ...parameters, type: 'object' }
  }
  // A root $ref / combinator / non-object type cannot be forwarded as-is. Keep
  // the description and expose an open object so the turn still runs.
  return {
    type: 'object',
    properties: {},
    additionalProperties: true,
    ...(typeof parameters.description === 'string' ? { description: parameters.description } : {}),
  }
}

function openAiTools(tools: readonly ToolSchema[] | undefined): Record<string, unknown>[] {
  return (tools ?? []).map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: normalizeToolParameters(tool.parameters),
    },
  }))
}

/** Facts the body builder needs beyond the raw GenerateOptions. */
export interface ChatBodyInput {
  options: GenerateOptions
  model: CoralModel
  resolved: ResolvedOptions
  readImage?: ReadRequestImage
}

/** Build the Chat Completions request body for one call. */
export async function buildChatBody(input: ChatBodyInput): Promise<Record<string, unknown>> {
  const { options, model, resolved } = input
  const supportsImages = model.inputModalities.includes('image')
  const system = systemTextOf(options)
  const messages = [
    ...(system !== '' ? [{ role: 'system', content: system }] : []),
    ...(await messagesToOpenAI(options.messages, {
      supportsImages,
      ...(input.readImage === undefined ? {} : { readImage: input.readImage }),
    })),
  ]
  const tools = openAiTools(options.tools)
  // By default the field is omitted: CoralBricks then applies the model's own
  // default output budget and fits it to the remaining context window.
  const configuredMax = effectiveMaxOutputTokens(model, resolved.maxOutputTokens)
  const ceiling = Math.min(model.maxOutputTokens ?? MAX_OUTPUT_TOKEN_LIMIT, MAX_OUTPUT_TOKEN_LIMIT)
  const maxTokens = options.maxTokens !== undefined
    ? Math.min(options.maxTokens, configuredMax ?? ceiling)
    : configuredMax
  const body: Record<string, unknown> = {
    model: model.id,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  }
  if (tools.length > 0) body.tools = tools
  if (maxTokens !== undefined) body.max_tokens = maxTokens
  if (options.temperature !== undefined) body.temperature = options.temperature
  if (options.stop !== undefined && options.stop.length > 0) body.stop = options.stop
  if (options.reasoningEffort !== undefined && model.reasoning !== undefined) {
    body.reasoning_effort = options.reasoningEffort
  }
  if (resolved.promptCacheKey && options.sessionId !== undefined) {
    body.prompt_cache_key = String(options.sessionId).slice(0, 512)
  }
  return body
}
