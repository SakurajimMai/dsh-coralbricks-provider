import test from 'node:test'
import assert from 'node:assert/strict'
import { messagesToOpenAI, systemTextOf, longEdgeDimensions, requestImageTarget } from '../src/messages.ts'
import type { RequestMessage } from '@deepseek-ai/dsh-llm'

function user(text: string): RequestMessage {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function assistant(content: RequestMessage['content']): RequestMessage {
  return {
    role: 'assistant',
    id: 'm-assistant' as never,
    source: { kind: 'model', provider: 'coralbricks', model: 'deepseek-v4.1-flash-fast' } as never,
    content,
  }
}

function tool(toolCallId: string, text: string, isError = false): RequestMessage {
  return {
    role: 'tool',
    id: 'm-tool' as never,
    toolCallId: toolCallId as never,
    source: { kind: 'tool', toolCallId: toolCallId as never, name: 'read_file' } as never,
    isError,
    content: [{ type: 'text', text }],
  }
}

test('systemTextOf folds the top-level system and system-role messages', () => {
  const messages = [
    { role: 'system', id: 's1' as never, source: { kind: 'system-prompt' } as never, content: [{ type: 'text', text: 'A' }] },
    { role: 'system', id: 's2' as never, source: { kind: 'system-prompt' } as never, content: [{ type: 'text', text: 'B' }] },
  ] as unknown as RequestMessage[]
  assert.equal(systemTextOf({ system: 'top', messages }), 'top\n\nA\n\nB')
})

test('plain user and assistant text convert to OpenAI strings', async () => {
  const out = await messagesToOpenAI([
    user('hello'),
    assistant([{ type: 'reasoning', text: 'thinking' }, { type: 'text', text: 'answer' }]),
  ], { supportsImages: false })
  assert.deepEqual(out[0], { role: 'user', content: 'hello' })
  assert.deepEqual(out[1], { role: 'assistant', content: 'answer', reasoning_content: 'thinking' })
})

test('only tool calls with a paired result are replayed', async () => {
  const out = await messagesToOpenAI([
    user('read it'),
    assistant([
      { type: 'tool-call', id: 'call-1' as never, name: 'read_file', arguments: '{"path":"a"}' },
      { type: 'tool-call', id: 'call-2' as never, name: 'read_file', arguments: '{"path":"b"}' },
    ]),
    tool('call-1', 'contents'),
  ], { supportsImages: false })
  const callMessage = out[1] as { role: string; content: unknown; tool_calls: Array<{ id: string; function: { name: string; arguments: string } }> }
  assert.equal(callMessage.role, 'assistant')
  assert.equal(callMessage.content, null)
  assert.equal(callMessage.tool_calls.length, 1)
  assert.equal(callMessage.tool_calls[0]!.id, 'call-1')
  assert.deepEqual(out[2], { role: 'tool', tool_call_id: 'call-1', content: 'contents' })
})

test('overlong tool call ids are aliased consistently for call and result', async () => {
  const longId = 'x'.repeat(80)
  const out = await messagesToOpenAI([
    assistant([{ type: 'tool-call', id: longId as never, name: 't', arguments: '{}' }]),
    tool(longId, 'ok'),
  ], { supportsImages: false })
  const callMessage = out[0] as { tool_calls: Array<{ id: string }> }
  assert.ok(callMessage.tool_calls[0]!.id.length <= 64)
  assert.equal((out[1] as { tool_call_id: string }).tool_call_id, callMessage.tool_calls[0]!.id)
})

test('orphan tool results are dropped', async () => {
  const out = await messagesToOpenAI([user('hi'), tool('missing', 'result')], { supportsImages: false })
  assert.equal(out.length, 1)
  assert.equal(out[0]!.role, 'user')
})

test('assistant turn with reasoning only keeps an empty string content', async () => {
  const out = await messagesToOpenAI([
    assistant([{ type: 'reasoning', text: 'only thought' }]),
  ], { supportsImages: false })
  assert.deepEqual(out[0], { role: 'assistant', content: '', reasoning_content: 'only thought' })
})

test('image blocks are placeholders when the model is text-only', async () => {
  const out = await messagesToOpenAI([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image', attachment: { attachmentId: 'a', mediaType: 'image/png', bytes: 10, width: 10, height: 10 } },
      ],
    } as unknown as RequestMessage,
  ], { supportsImages: false })
  assert.deepEqual(out[0], {
    role: 'user',
    content: [
      { type: 'text', text: 'look' },
      { type: 'text', text: '[image omitted: the model does not accept image input]' },
    ],
  })
})

test('longEdgeDimensions preserves aspect and never enlarges', () => {
  assert.deepEqual(longEdgeDimensions(2000, 1000, 1568), { width: 1568, height: 784 })
  assert.deepEqual(longEdgeDimensions(100, 50, 1568), { width: 100, height: 50 })
  assert.deepEqual(longEdgeDimensions(0, 0, 1568), { width: 1, height: 1 })
  const target = requestImageTarget({ attachmentId: 'a', mediaType: 'image/png', bytes: 1, width: 100, height: 100 } as never)
  assert.equal(target.maxImageBytes, 1024 * 1024)
})
