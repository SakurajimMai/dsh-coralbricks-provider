/**
 * Message conversion: harness `RequestMessage[]` -> OpenAI Chat Completions
 * messages.
 *
 * Reasoning is replayed as `reasoning_content` on assistant turns (DeepSeek's
 * Chat Completions convention). Only tool calls with a paired tool result are
 * replayed, so a dropped result can never leave an unanswered call on the
 * wire. Tool-result images travel in a user message right after the tool
 * message because `role: 'tool'` content is text-only on the OpenAI wire.
 *
 * Modeled after the OpenAI codec in dsh-commandcode-provider (MIT).
 *
 * @module dsh-coralbricks-provider/messages
 */

import {
  LlmError,
  ToolCallId,
  type ContentBlock,
  type ImageBlock,
  type RequestMessage,
  type ToolCallBlock,
} from '@deepseek-ai/dsh-llm'
import type { AttachmentStore, ImageAttachmentRef, ImageRequestTarget, RequestImageAttachment } from '@deepseek-ai/dsh-attachment'

/** Long edge one request image may keep, in pixels. */
export const REQUEST_IMAGE_MAX_LONG_EDGE = 1568
/** Encoded bytes one request image may keep, before base64 expansion. */
export const REQUEST_IMAGE_MAX_ENCODED_BYTES = 1024 * 1024

/** Read one attachment's request-sized image version. */
export type ReadRequestImage = (ref: ImageAttachmentRef) => Promise<RequestImageAttachment>

/** Aspect-preserving projection onto a long-edge budget; never enlarges. */
export function longEdgeDimensions(
  width: number,
  height: number,
  longEdge: number,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: Math.max(1, Math.round(width) || 1), height: Math.max(1, Math.round(height) || 1) }
  }
  if (longEdge >= Math.max(width, height)) return { width, height }
  return width >= height
    ? { width: longEdge, height: Math.max(1, Math.round((longEdge * height) / width)) }
    : { width: Math.max(1, Math.round((longEdge * width) / height)), height: longEdge }
}

/** The request target for one normalized attachment. */
export function requestImageTarget(ref: ImageAttachmentRef): ImageRequestTarget {
  const projected = longEdgeDimensions(ref.width, ref.height, REQUEST_IMAGE_MAX_LONG_EDGE)
  return {
    ...projected,
    maxImageBytes: REQUEST_IMAGE_MAX_ENCODED_BYTES,
    imageTargetBytes: REQUEST_IMAGE_MAX_ENCODED_BYTES,
  }
}

/** Build a per-request image reader over the durable attachment service. */
export function createImageReader(attachments: AttachmentStore, signal?: AbortSignal): ReadRequestImage {
  const cache = new Map<string, Promise<RequestImageAttachment>>()
  return (ref) => {
    signal?.throwIfAborted()
    const target = requestImageTarget(ref)
    const key = JSON.stringify([ref.attachmentId, target])
    let pending = cache.get(key)
    if (pending === undefined) {
      pending = attachments.readImageRequest(ref, target, signal)
      cache.set(key, pending)
    }
    return pending
  }
}

interface ToolResultView {
  readonly toolCallId: string
  readonly isError: boolean
  readonly content: readonly ContentBlock[]
}

function toolResultOf(message: RequestMessage): ToolResultView | undefined {
  if (message.role !== 'tool') return undefined
  const { toolCallId, content } = message
  if (typeof toolCallId !== 'string' || toolCallId === '') return undefined
  return { toolCallId, isError: message.isError === true, content }
}

interface ToolMedia {
  text: string
  images: ImageAttachmentRef[]
}

function toolResultMedia(result: ToolResultView): ToolMedia {
  const chunks: string[] = []
  const images: ImageAttachmentRef[] = []
  const seen = new Set<string>()
  for (const block of result.content) {
    if (block.type === 'text' || block.type === 'reasoning') {
      if (block.text !== '') chunks.push(block.text)
      continue
    }
    if (block.type === 'image' && !seen.has(block.attachment.attachmentId)) {
      seen.add(block.attachment.attachmentId)
      images.push(block.attachment)
    }
  }
  return { text: chunks.join('\n'), images }
}

const MAX_WIRE_TOOL_CALL_ID_LENGTH = 64

/** Map overlong paired tool-call ids to short per-request aliases. */
function wireToolCallIds(paired: ReadonlySet<string>): Map<string, string> {
  const wire = new Map<string, string>()
  const taken = new Set<string>()
  for (const id of paired) {
    if (id.length <= MAX_WIRE_TOOL_CALL_ID_LENGTH) {
      wire.set(id, id)
      taken.add(id)
    }
  }
  let seq = 1
  for (const id of paired) {
    if (wire.has(id)) continue
    let alias = `cb-${seq++}`
    while (taken.has(alias)) alias = `cb-${seq++}`
    wire.set(id, alias)
    taken.add(alias)
  }
  return wire
}

function pairedToolCalls(messages: readonly RequestMessage[]): { paired: Set<string>; callIds: Set<string> } {
  const callIds = new Set<string>()
  const resultIds = new Set<string>()
  for (const message of messages) {
    const result = toolResultOf(message)
    if (result !== undefined) resultIds.add(result.toolCallId)
    for (const block of message.content) {
      if (message.role === 'assistant' && block.type === 'tool-call') callIds.add(block.id)
    }
  }
  return {
    paired: new Set([...callIds].filter(id => resultIds.has(id))),
    callIds,
  }
}

function textOf(blocks: readonly ContentBlock[]): string {
  let text = ''
  for (const block of blocks) if (block.type === 'text') text += block.text
  return text
}

function reasoningOf(blocks: readonly ContentBlock[]): string {
  let text = ''
  for (const block of blocks) if (block.type === 'reasoning') text += block.text
  return text
}

async function imagePart(
  block: ImageBlock,
  readImage: ReadRequestImage | undefined,
): Promise<Record<string, unknown>> {
  if (readImage === undefined) {
    throw new LlmError('Image input requires the durable attachment service', 'UNSUPPORTED_CONTENT')
  }
  const version = await readImage(block.attachment)
  const base64 = Buffer.from(version.data).toString('base64')
  return { type: 'image_url', image_url: { url: `data:${version.mediaType};base64,${base64}` } }
}

/** Conversion options. */
export interface MessageCodecOptions {
  readImage?: ReadRequestImage
  /** Whether the target model accepts image input. */
  supportsImages: boolean
}

/**
 * Convert harness messages to OpenAI Chat Completions messages. System-role
 * messages are folded into the top-level system prompt by the caller and are
 * skipped here.
 */
export async function messagesToOpenAI(
  messages: readonly RequestMessage[],
  options: MessageCodecOptions,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  const { paired, callIds } = pairedToolCalls(messages)
  const wireIds = wireToolCallIds(paired)
  let pendingImages: Record<string, unknown>[] = []
  let pendingNote = ''

  const flushPendingImages = (): void => {
    if (pendingImages.length === 0) return
    out.push({
      role: 'user',
      content: [
        ...(pendingNote === '' ? [] : [{ type: 'text', text: pendingNote }]),
        ...pendingImages,
      ],
    })
    pendingImages = []
    pendingNote = ''
  }

  for (const message of messages) {
    const result = toolResultOf(message)
    if (message.role === 'tool' && result !== undefined) {
      if (!callIds.has(result.toolCallId)) continue
      const media = toolResultMedia(result)
      const wireId = wireIds.get(result.toolCallId) ?? result.toolCallId
      let content = media.text
      if (media.images.length > 0) {
        if (options.supportsImages) {
          for (const ref of media.images) {
            pendingImages.push(await imagePart({ type: 'image', attachment: ref }, options.readImage))
          }
          pendingNote = `Attached image(s) from tool result (${wireId}):`
        } else {
          content = `${content}${content === '' ? '' : '\n'}[image omitted: the model does not accept image input]`
        }
      }
      out.push({ role: 'tool', tool_call_id: wireId, content })
      continue
    }
    flushPendingImages()
    if (message.role === 'system') continue
    if (message.role === 'developer') {
      const text = textOf(message.content)
      if (text !== '') out.push({ role: 'system', content: text })
      continue
    }
    if (message.role === 'user') {
      const parts: Record<string, unknown>[] = []
      for (const block of message.content) {
        if (block.type === 'text') {
          parts.push({ type: 'text', text: block.text })
        } else if (block.type === 'image') {
          if (options.supportsImages) parts.push(await imagePart(block, options.readImage))
          else parts.push({ type: 'text', text: '[image omitted: the model does not accept image input]' })
        }
      }
      if (parts.length === 0) {
        out.push({ role: 'user', content: '' })
      } else if (parts.length === 1 && parts[0]!.type === 'text') {
        out.push({ role: 'user', content: parts[0]!.text })
      } else {
        out.push({ role: 'user', content: parts })
      }
      continue
    }
    if (message.role === 'assistant') {
      const text = textOf(message.content)
      const reasoning = reasoningOf(message.content)
      const toolCalls = message.content
        .filter((block): block is ToolCallBlock => block.type === 'tool-call' && paired.has(block.id))
        .map(block => ({
          id: wireIds.get(block.id) ?? block.id,
          type: 'function' as const,
          function: { name: block.name, arguments: block.arguments },
        }))
      if (text === '' && reasoning === '' && toolCalls.length === 0) continue
      const assistant: Record<string, unknown> = {
        role: 'assistant',
        content: text !== '' ? text : (toolCalls.length > 0 ? null : ''),
      }
      if (reasoning !== '') assistant.reasoning_content = reasoning
      if (toolCalls.length > 0) assistant.tool_calls = toolCalls
      out.push(assistant)
    }
  }
  flushPendingImages()
  return out
}

/** Fold top-level `system` plus system-role messages into one system string. */
export function systemTextOf(options: { system?: string; messages: readonly RequestMessage[] }): string {
  const parts: string[] = []
  if (options.system !== undefined && options.system !== '') parts.push(options.system)
  for (const message of options.messages) {
    if (message.role !== 'system') continue
    const text = textOf(message.content)
    if (text !== '') parts.push(text)
  }
  return parts.join('\n\n')
}

/** Brand helper re-exported for the stream emitter. */
export function toolCallId(id: string): ToolCallId {
  return ToolCallId(id)
}
