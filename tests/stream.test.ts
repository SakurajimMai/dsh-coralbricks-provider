import test from 'node:test'
import assert from 'node:assert/strict'
import { readChatStream, mapUsage, mapFinishReason } from '../src/stream.ts'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'

function sse(lines: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

async function collect(response: Response): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of readChatStream(response, { idleTimeoutMs: 1000 })) chunks.push(chunk)
  return chunks
}

test('streams text, reasoning, tool calls, usage and finish', async () => {
  const chunks = await collect(sse([
    'data: {"choices":[{"index":0,"delta":{"reasoning_content":"think "}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{"reasoning_content":"more"}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{"content":"lo"}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a\\"}"}}]}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120,"prompt_tokens_details":{"cached_tokens":40},"completion_tokens_details":{"reasoning_tokens":5}}}\n\n',
    'data: [DONE]\n\n',
  ]))
  const types = chunks.map(chunk => chunk.type)
  assert.equal(types[0], 'block-start')
  assert.equal(chunks[0]!.type === 'block-start' && chunks[0]!.blockType, 'reasoning')
  assert.ok(types.includes('reasoning-delta'))
  assert.ok(types.includes('text-delta'))
  assert.ok(types.includes('tool-call-delta'))
  const endBlocks = chunks.filter(chunk => chunk.type === 'block-end')
  assert.equal(endBlocks.length, 3)
  const toolEnd = endBlocks.find(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
  assert.ok(toolEnd !== undefined && toolEnd.type === 'block-end' && toolEnd.block.type === 'tool-call')
  assert.equal(toolEnd.block.name, 'read_file')
  assert.equal(toolEnd.block.arguments, '{"path":"a"}')
  const usage = chunks.find(chunk => chunk.type === 'usage')
  assert.ok(usage !== undefined && usage.type === 'usage')
  assert.equal(usage.usage.inputTokens, 60)
  assert.equal(usage.usage.cacheReadTokens, 40)
  assert.equal(usage.usage.outputTokens, 20)
  assert.equal(usage.usage.reasoningTokens, 5)
  assert.equal(usage.usage.totalTokens, 120)
  const finish = chunks.at(-1)
  assert.ok(finish !== undefined && finish.type === 'finish')
  assert.equal(finish.reason.kind, 'tool-calls')
})

function toolEvent(calls: unknown[], finish_reason?: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: calls }, finish_reason }] })}\n\n`
}

test('validates interleaved calls after assembly and preserves raw arguments', async () => {
  const chunks = await collect(sse([
    toolEvent([
      { index: 0, id: 'a', function: { name: 'read', arguments: '' } },
      { index: 1, id: 'b', function: { name: 'list' } },
    ]),
    toolEvent([
      { index: 1, function: { arguments: '{}' } },
      { index: 0, function: { arguments: ' {"path":' } },
    ]),
    toolEvent([{ index: 0, function: { arguments: ' "中文"} ' } }], 'tool_calls'),
    'data: [DONE]\n\n',
  ]))
  const blocks = chunks.flatMap(chunk => chunk.type === 'block-end' ? [chunk.block] : [])
  assert.deepEqual(blocks, [
    { type: 'tool-call', id: 'a', name: 'read', arguments: ' {"path": "中文"} ' },
    { type: 'tool-call', id: 'b', name: 'list', arguments: '{}' },
  ])
  assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'tool-calls' } })
})

test('rejects missing, damaged or non-object arguments before closing any tool call', async () => {
  for (const args of [undefined, '', ' ', '{"path":', '{}{}', 'null', '[]', '42', '"text"', {}, null]) {
    const response = sse([
      toolEvent([
        { index: 0, function: { name: 'list', arguments: '{}' } },
        { index: 1, function: { name: 'read', arguments: args } },
      ], 'tool_calls'),
      'data: [DONE]\n\n',
    ])
    const seen: StreamChunk[] = []
    await assert.rejects(async () => {
      for await (const chunk of readChatStream(response, { idleTimeoutMs: 1000 })) seen.push(chunk)
    }, { code: 'MALFORMED_RESPONSE' })
    assert.ok(!seen.some(chunk => chunk.type === 'block-end' || chunk.type === 'finish'))
  }
})

test('does not silently drop damaged fragments or accept a missing call or name', async () => {
  for (const lines of [
    [toolEvent([], 'tool_calls')],
    [toolEvent([null], 'stop')],
    [toolEvent([{ function: 'bad' }], 'stop')],
    [toolEvent([{ function: { arguments: '{}' } }], 'stop')],
    [toolEvent([{ function: { name: 'read', arguments: '{' } }]), 'data: [DONE]\n\n'],
    [toolEvent([{ function: { name: 'read', arguments: '{' } }]),
      toolEvent([{ function: { arguments: 1 } }]), toolEvent([{ function: { arguments: '}' } }], 'stop')],
  ]) {
    await assert.rejects(collect(sse(lines)), { code: 'MALFORMED_RESPONSE' })
  }
})

test('distinguishes premature EOF from length-limited tool calls and empty length finishes', async () => {
  const partial = [{ function: { name: 'read', arguments: '{"path":' } }]
  await assert.rejects(collect(sse([toolEvent(partial)])), { code: 'STREAM_CLOSED' })
  for (const calls of [partial, [], [{ function: { name: 'read', arguments: null } }]]) {
    const chunks = await collect(sse([toolEvent(calls, 'length'), 'data: [DONE]\n\n']))
    assert.ok(!chunks.some(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call'))
    assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'max-tokens' } })
  }
})

test('malformed stream data fails the response', async () => {
  await assert.rejects(
    collect(sse(['data: {"choices":\n\n', 'data: [DONE]\n\n'])),
    (error: unknown) => (error as { code?: string }).code === 'MALFORMED_RESPONSE',
  )
})

test('a stream without a terminal event fails as STREAM_CLOSED', async () => {
  await assert.rejects(
    collect(sse(['data: {"choices":[{"index":0,"delta":{"content":"hi"}}]}\n\n'])),
    (error: unknown) => (error as { code?: string }).code === 'STREAM_CLOSED',
  )
})

test('an in-stream error event is classified', async () => {
  await assert.rejects(
    collect(sse(['data: {"error":{"message":"bad key","code":"invalid_api_key"}}\n\n'])),
    (error: unknown) => (error as { code?: string }).code === 'AUTH',
  )
})

test('an empty completed response becomes EMPTY_RESPONSE', async () => {
  const chunks = await collect(sse([
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":0,"total_tokens":5}}\n\n',
    'data: [DONE]\n\n',
  ]))
  const finish = chunks.at(-1)
  assert.ok(finish !== undefined && finish.type === 'finish')
  assert.equal(finish.reason.kind, 'error')
  assert.equal(finish.reason.kind === 'error' && finish.reason.failure.code, 'EMPTY_RESPONSE')
})

test('mapUsage keeps disjoint input buckets and maps finish reasons', () => {
  const usage = mapUsage({
    prompt_tokens: 10,
    completion_tokens: 5,
    prompt_tokens_details: { cached_tokens: 4, cache_write_tokens: 2 },
  })
  assert.deepEqual(usage, {
    inputTokens: 4,
    outputTokens: 5,
    totalTokens: 15,
    cacheReadTokens: 4,
    cacheWriteTokens: 2,
  })
  assert.deepEqual(mapFinishReason('length', false), { kind: 'max-tokens' })
  assert.deepEqual(mapFinishReason('stop', false), { kind: 'stop' })
  assert.deepEqual(mapFinishReason('stop', true), { kind: 'tool-calls' })
  assert.equal(mapFinishReason('content_filter', false).kind, 'error')
})
