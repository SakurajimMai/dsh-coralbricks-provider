/**
 * CoralBricks SSE stream decoding and harness chunk emission.
 *
 * Handles OpenAI Chat Completions chunks: text deltas, DeepSeek reasoning
 * (`reasoning_content` / `reasoning` / `reasoning_details`), streamed tool
 * calls, the final usage-bearing chunk and `[DONE]`. Malformed JSON or a
 * truncated stream fails the response instead of assembling damaged tool
 * arguments.
 *
 * @module dsh-coralbricks-provider/stream
 */

import {
  ToolCallId,
  LlmError,
  type FinishReason,
  type StreamChunk,
  type TokenUsage,
} from '@deepseek-ai/dsh-llm'
import { errorFromStreamEvent } from './errors.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Concatenate the text of an OpenRouter-shaped `reasoning_details` array. */
function reasoningDetailsText(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined
  let text = ''
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const exact = stringValue(entry.text)
    const summary = stringValue(entry.summary)
    text += exact !== undefined && exact !== '' ? exact : (summary ?? '')
  }
  return text === '' ? undefined : text
}

/** Map CoralBricks usage counters onto the harness's disjoint TokenUsage. */
export function mapUsage(raw: unknown): TokenUsage | undefined {
  if (!isRecord(raw)) return undefined
  const promptTokens = numberValue(raw.prompt_tokens)
  const completionTokens = numberValue(raw.completion_tokens)
  if (promptTokens === undefined || completionTokens === undefined) return undefined
  const details = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : undefined
  const completionDetails = isRecord(raw.completion_tokens_details) ? raw.completion_tokens_details : undefined
  const cached = numberValue(details?.cached_tokens) ?? 0
  const cacheWrite = numberValue(details?.cache_write_tokens) ?? 0
  const reasoning = numberValue(completionDetails?.reasoning_tokens)
  const total = numberValue(raw.total_tokens) ?? promptTokens + completionTokens
  const uncached = Math.max(0, promptTokens - cached - cacheWrite)
  return {
    inputTokens: uncached,
    outputTokens: completionTokens,
    totalTokens: total,
    ...(cached > 0 ? { cacheReadTokens: cached } : {}),
    ...(cacheWrite > 0 ? { cacheWriteTokens: cacheWrite } : {}),
    ...(reasoning !== undefined && reasoning > 0 ? { reasoningTokens: reasoning } : {}),
  }
}

/** Map an OpenAI `finish_reason` onto the harness finish vocabulary. */
export function mapFinishReason(reason: string | undefined, sawToolCalls: boolean): FinishReason {
  switch (reason) {
    case 'length': return { kind: 'max-tokens' }
    case 'tool_calls':
    case 'function_call': return { kind: 'tool-calls' }
    case 'content_filter':
      return {
        kind: 'error',
        failure: { message: 'CoralBricks refused the response (content_filter)', code: 'CONTENT_REFUSED' },
      }
    case 'stop':
    case undefined:
      return sawToolCalls ? { kind: 'tool-calls' } : { kind: 'stop' }
    default:
      return sawToolCalls ? { kind: 'tool-calls' } : { kind: 'stop' }
  }
}

interface OpenToolCall {
  index: number
  id: string
  name: string
  arguments: string
}

interface AssemblerState {
  nextIndex: number
  textIndex: number
  text: string
  reasoningIndex: number
  reasoning: string
  toolCalls: Map<number, OpenToolCall>
  toolOrder: number[]
  finishReason: string | undefined
  sawToolCalls: boolean
  malformedToolDelta: boolean
  sawContent: boolean
}

function createState(): AssemblerState {
  return {
    nextIndex: 0,
    textIndex: -1,
    text: '',
    reasoningIndex: -1,
    reasoning: '',
    toolCalls: new Map(),
    toolOrder: [],
    finishReason: undefined,
    sawToolCalls: false,
    malformedToolDelta: false,
    sawContent: false,
  }
}

function appendText(state: AssemblerState, text: string): StreamChunk[] {
  if (text === '') return []
  state.sawContent = true
  const chunks: StreamChunk[] = []
  if (state.textIndex < 0) {
    state.textIndex = state.nextIndex++
    chunks.push({ type: 'block-start', index: state.textIndex, blockType: 'text' })
  }
  state.text += text
  chunks.push({ type: 'text-delta', index: state.textIndex, text })
  return chunks
}

function appendReasoning(state: AssemblerState, text: string): StreamChunk[] {
  if (text === '') return []
  state.sawContent = true
  const chunks: StreamChunk[] = []
  if (state.reasoningIndex < 0) {
    state.reasoningIndex = state.nextIndex++
    chunks.push({ type: 'block-start', index: state.reasoningIndex, blockType: 'reasoning' })
  }
  state.reasoning += text
  chunks.push({ type: 'reasoning-delta', index: state.reasoningIndex, text })
  return chunks
}

function appendToolCall(
  state: AssemblerState,
  wireIndex: number,
  id: string | undefined,
  name: string | undefined,
  argumentsDelta: string,
): StreamChunk[] {
  state.sawContent = true
  state.sawToolCalls = true
  const chunks: StreamChunk[] = []
  let call = state.toolCalls.get(wireIndex)
  if (call === undefined) {
    call = { index: state.nextIndex++, id: id ?? '', name: name ?? '', arguments: '' }
    state.toolCalls.set(wireIndex, call)
    state.toolOrder.push(wireIndex)
    chunks.push({ type: 'block-start', index: call.index, blockType: 'tool-call' })
  }
  if (id !== undefined && id !== '') call.id = id
  if (name !== undefined && name !== '') call.name = name
  if (argumentsDelta !== '') call.arguments += argumentsDelta
  chunks.push({
    type: 'tool-call-delta',
    index: call.index,
    id: ToolCallId(call.id === '' ? `call-${wireIndex}` : call.id),
    ...(call.name === '' ? {} : { name: call.name }),
    argumentsDelta,
  })
  return chunks
}

/** Validate all calls before exposing any completed tool block. */
function validateToolCalls(state: AssemblerState): void {
  if (state.malformedToolDelta || state.toolCalls.size === 0) {
    throw new LlmError('Missing or malformed CoralBricks tool call', 'MALFORMED_RESPONSE')
  }
  for (const call of state.toolCalls.values()) {
    if (!call.name.trim()) throw new LlmError('Missing CoralBricks tool name', 'MALFORMED_RESPONSE')
    let parsed: unknown
    try {
      parsed = JSON.parse(call.arguments)
    } catch {
      // Never echo parser diagnostics containing potentially sensitive arguments.
      throw new LlmError('Invalid CoralBricks tool arguments', 'MALFORMED_RESPONSE')
    }
    if (!isRecord(parsed)) throw new LlmError('Expected a CoralBricks tool arguments object', 'MALFORMED_RESPONSE')
  }
}

function closeBlocks(state: AssemblerState, finish: FinishReason): StreamChunk[] {
  const chunks: StreamChunk[] = []
  if (state.reasoningIndex >= 0) {
    chunks.push({ type: 'block-end', index: state.reasoningIndex, block: { type: 'reasoning', text: state.reasoning } })
  }
  if (state.textIndex >= 0) {
    chunks.push({ type: 'block-end', index: state.textIndex, block: { type: 'text', text: state.text } })
  }
  // A length limit or refusal can interrupt a call mid-argument.
  if (finish.kind !== 'tool-calls') return chunks
  for (const wireIndex of state.toolOrder) {
    const call = state.toolCalls.get(wireIndex)!
    chunks.push({
      type: 'block-end',
      index: call.index,
      block: {
        type: 'tool-call',
        id: ToolCallId(call.id === '' ? `call-${wireIndex}` : call.id),
        name: call.name,
        arguments: call.arguments,
      },
    })
  }
  return chunks
}

/** Process one decoded JSON event object, returning emitted chunks. */
export function handleChatEvent(state: AssemblerState, event: unknown, status?: number): StreamChunk[] {
  if (!isRecord(event)) return []
  if (event.error !== undefined) throw errorFromStreamEvent(event.error, status)
  const chunks: StreamChunk[] = []
  const choices = Array.isArray(event.choices) ? event.choices : []
  const choice = isRecord(choices[0]) ? choices[0] : undefined
  const delta = isRecord(choice?.delta) ? choice.delta : undefined
  if (delta !== undefined) {
    const reasoning = stringValue(delta.reasoning_content) ?? stringValue(delta.reasoning)
      ?? reasoningDetailsText(delta.reasoning_details)
    if (reasoning !== undefined) chunks.push(...appendReasoning(state, reasoning))
    const content = delta.content
    if (typeof content === 'string') chunks.push(...appendText(state, content))
    else if (Array.isArray(content)) {
      for (const part of content) {
        if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') {
          chunks.push(...appendText(state, part.text))
        }
      }
    }
    if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) state.malformedToolDelta = true
    const toolCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : []
    for (const raw of toolCalls) {
      if (!isRecord(raw)) {
        state.malformedToolDelta = true
        continue
      }
      const wireIndex = typeof raw.index === 'number' && Number.isSafeInteger(raw.index) && raw.index >= 0 ? raw.index : 0
      const fn = isRecord(raw.function) ? raw.function : undefined
      if ((raw.function != null && !fn) || (fn?.arguments !== undefined && typeof fn.arguments !== 'string')) {
        state.malformedToolDelta = true
      }
      chunks.push(...appendToolCall(
        state,
        wireIndex,
        stringValue(raw.id),
        stringValue(fn?.name),
        stringValue(fn?.arguments) ?? '',
      ))
    }
    if (typeof delta.refusal === 'string' && delta.refusal !== '') {
      chunks.push(...appendText(state, delta.refusal))
    }
  }
  const finish = stringValue(choice?.finish_reason)
  if (finish !== undefined && finish !== '') state.finishReason = finish
  return chunks
}

async function readWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new LlmError(`CoralBricks stream stalled for ${timeoutMs}ms`, 'TIMEOUT'))
    }, timeoutMs)
  })
  try {
    return await Promise.race([reader.read(), timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Stream context for one response. */
export interface ChatStreamContext {
  signal?: AbortSignal
  idleTimeoutMs: number
  status?: number
}

/**
 * Decode one SSE response body into harness chunks, ending with `usage` (when
 * the provider reported it) and one terminal `finish`.
 */
export async function* readChatStream(
  response: Response,
  context: ChatStreamContext,
): AsyncGenerator<StreamChunk> {
  if (response.body === null) throw new LlmError('CoralBricks response carried no body', 'MALFORMED_RESPONSE')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const state = createState()
  let buffer = ''
  let dataLines: string[] = []
  let sawDone = false
  let usage: TokenUsage | undefined
  let eventError: unknown

  const handleData = (data: string): StreamChunk[] => {
    const trimmed = data.trim()
    if (trimmed === '') return []
    if (trimmed === '[DONE]') {
      sawDone = true
      return []
    }
    let event: unknown
    try {
      event = JSON.parse(trimmed) as unknown
    } catch {
      throw new LlmError('Invalid CoralBricks stream data', 'MALFORMED_RESPONSE')
    }
    if (isRecord(event) && event.usage !== undefined) {
      const mapped = mapUsage(event.usage)
      if (mapped !== undefined) usage = mapped
    }
    return handleChatEvent(state, event, context.status)
  }

  const processLine = (line: string): StreamChunk[] => {
    if (line === '') {
      if (dataLines.length === 0) return []
      const data = dataLines.join('\n')
      dataLines = []
      return handleData(data)
    }
    if (line.startsWith(':')) return []
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''))
      return []
    }
    if (/^(event|id|retry):/.test(line)) return []
    // Tolerate a bare JSON line (some proxies drop the `data:` prefix).
    if (line.startsWith('{')) {
      dataLines.push(line)
      const data = dataLines.join('\n')
      dataLines = []
      return handleData(data)
    }
    return []
  }

  try {
    while (true) {
      context.signal?.throwIfAborted()
      let result: ReadableStreamReadResult<Uint8Array>
      try {
        result = await readWithTimeout(reader, context.idleTimeoutMs)
      } catch (error: unknown) {
        if (context.signal?.aborted === true) throw new LlmError('CoralBricks request aborted', 'ABORTED')
        if (error instanceof LlmError) throw error
        throw new LlmError(
          `CoralBricks stream read failed: ${error instanceof Error ? error.message : String(error)}`,
          'TRANSPORT',
        )
      }
      if (result.done) {
        buffer += decoder.decode()
        break
      }
      buffer += decoder.decode(result.value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        const chunks = processLine(line)
        for (const chunk of chunks) yield chunk
        if (sawDone) break
        newline = buffer.indexOf('\n')
      }
      if (sawDone) break
    }
    if (!sawDone) {
      if (buffer !== '') {
        const chunks = processLine(buffer.replace(/\r$/, ''))
        for (const chunk of chunks) yield chunk
      }
      if (dataLines.length > 0) {
        const chunks = processLine('')
        for (const chunk of chunks) yield chunk
      }
    }
  } catch (error: unknown) {
    if (context.signal?.aborted === true) throw new LlmError('CoralBricks request aborted', 'ABORTED')
    eventError = error
  } finally {
    try {
      if (eventError !== undefined || sawDone) await reader.cancel()
    } catch {
      // The stream is already closed or errored.
    }
    try {
      reader.releaseLock()
    } catch {
      // Already released.
    }
  }
  if (eventError !== undefined) throw eventError
  if (!sawDone && state.finishReason === undefined) {
    throw new LlmError('CoralBricks stream ended without a terminal event', 'STREAM_CLOSED')
  }
  const finish = mapFinishReason(state.finishReason, state.sawToolCalls || state.malformedToolDelta)
  if (finish.kind === 'tool-calls') validateToolCalls(state)
  if (!state.sawContent && finish.kind === 'stop') {
    yield { type: 'usage', usage: usage ?? { inputTokens: 0, outputTokens: 0 } }
    yield {
      type: 'finish',
      reason: {
        kind: 'error',
        failure: { message: 'CoralBricks returned a completed response with no content', code: 'EMPTY_RESPONSE' },
      },
    }
    return
  }
  for (const chunk of closeBlocks(state, finish)) yield chunk
  if (usage !== undefined) yield { type: 'usage', usage }
  yield { type: 'finish', reason: finish }
}
