/**
 * Error classification for the CoralBricks gateway: HTTP responses and
 * in-stream `{error}` objects map onto the harness failure vocabulary.
 *
 * CoralBricks errors follow the OpenAI shape
 * `{"error": {"message", "type", "code"}}` with documented codes such as
 * `invalid_api_key`, `insufficient_credits`, `rate_limit_exceeded`,
 * `concurrency_limit`, `model_not_accepted`, `model_retired`,
 * `context_length_exceeded`, `upstream_error` and `backend_unconfigured`.
 *
 * @module dsh-coralbricks-provider/errors
 */

import { LlmError, ProviderRequestId, type BuiltinLlmFailureCode } from '@deepseek-ai/dsh-llm'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Extract the provider-requested retry delay from response headers. */
export function retryAfterMs(headers: Headers): number | undefined {
  const milliseconds = Number.parseFloat(headers.get('retry-after-ms') ?? '')
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds
  const retryAfter = headers.get('retry-after')
  if (retryAfter === null) return undefined
  const seconds = Number.parseFloat(retryAfter)
  const delay = Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000
  return Number.isFinite(delay) && delay > 0 ? delay : undefined
}

/** Provider request id from the usual response headers. */
export function requestIdOf(headers: Headers): string | undefined {
  const id = headers.get('x-request-id') ?? headers.get('request-id') ?? headers.get('x-coral-request-id')
  return id !== null && id !== '' ? id : undefined
}

/** Parse a CoralBricks/OpenAI error body into `{code, message, type}`. */
export function parseErrorBody(bodyText: string): { code?: string; message: string; type?: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(bodyText) as unknown
  } catch {
    const trimmed = bodyText.trim()
    return { message: trimmed === '' ? 'empty error response' : trimmed.slice(0, 2000) }
  }
  if (isRecord(parsed)) {
    const error = isRecord(parsed.error) ? parsed.error : parsed
    const message = typeof error.message === 'string' && error.message !== '' ? error.message : bodyText.slice(0, 2000)
    const code = typeof error.code === 'string' ? error.code : undefined
    const type = typeof error.type === 'string' ? error.type : undefined
    return { ...(code === undefined ? {} : { code }), message, ...(type === undefined ? {} : { type }) }
  }
  return { message: bodyText.slice(0, 2000) }
}

/** Classify one provider error by HTTP status, code and message. */
export function classifyProviderError(
  status: number | undefined,
  code: string | undefined,
  message: string,
): BuiltinLlmFailureCode {
  const normalizedCode = code?.toLowerCase() ?? ''
  const lower = message.toLowerCase()
  if (normalizedCode === 'insufficient_credits') return 'QUOTA'
  if (normalizedCode === 'rate_limit_exceeded' || normalizedCode === 'concurrency_limit') return 'RATE_LIMIT'
  if (normalizedCode === 'context_length_exceeded'
    || /maximum context length|context length|context_length_exceeded|input length.*exceed/i.test(lower)) {
    return 'CONTEXT_WINDOW_EXCEEDED'
  }
  if (normalizedCode === 'model_not_accepted' || normalizedCode === 'model_retired'
    || normalizedCode === 'model_not_found') return 'MODEL_UNSUPPORTED'
  if (normalizedCode === 'missing_api_key' || normalizedCode === 'invalid_api_key'
    || normalizedCode === 'access_denied') return 'AUTH'
  if (normalizedCode === 'unsupported_content_type') return 'UNSUPPORTED_CONTENT'
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 402) return 'QUOTA'
  if (status === 429) return 'RATE_LIMIT'
  if (status === 404) return 'MODEL_UNSUPPORTED'
  if (status === 408) return 'TIMEOUT'
  if (status === 413) return 'INVALID_REQUEST'
  if (status === 400 || status === 422) return 'INVALID_REQUEST'
  if (status !== undefined && status >= 500) return 'SERVER'
  if (status !== undefined) return `HTTP_${status}`
  return 'UNKNOWN'
}

/** Build one LlmError from an HTTP error response. */
export function errorFromResponse(
  status: number,
  bodyText: string,
  headers: Headers,
): LlmError {
  const parsed = parseErrorBody(bodyText)
  const code = classifyProviderError(status, parsed.code, parsed.message)
  const retryAfter = retryAfterMs(headers)
  const requestId = requestIdOf(headers)
  return new LlmError(
    `CoralBricks ${status}${parsed.code === undefined ? '' : ` ${parsed.code}`}: ${parsed.message}`,
    code,
    {
      status,
      ...(retryAfter === undefined ? {} : { providerRetryAfterMs: retryAfter }),
      ...(requestId === undefined ? {} : { requestId: ProviderRequestId(requestId) }),
    },
  )
}

/** Build one LlmError from an in-stream error object. */
export function errorFromStreamEvent(error: unknown, status?: number): LlmError {
  const parsed = isRecord(error)
    ? {
        message: typeof error.message === 'string' && error.message !== '' ? error.message : 'CoralBricks stream error',
        ...(typeof error.code === 'string' ? { code: error.code } : {}),
      }
    : { message: 'CoralBricks stream error' }
  const code = classifyProviderError(status, parsed.code, parsed.message)
  return new LlmError(
    `CoralBricks stream error${parsed.code === undefined ? '' : ` (${parsed.code})`}: ${parsed.message}`,
    code,
    status === undefined ? undefined : { status },
  )
}

/** Classify a caught transport error. */
export function errorFromThrown(error: unknown, signal: AbortSignal | undefined, requestId?: string): LlmError {
  if (error instanceof LlmError) return error
  if (signal?.aborted === true) {
    return new LlmError('CoralBricks request aborted', 'ABORTED')
  }
  const message = error instanceof Error ? error.message : String(error)
  const name = error instanceof Error ? error.name : ''
  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out/i.test(message)) {
    return new LlmError(`CoralBricks request timed out: ${message}`, 'TIMEOUT', requestId === undefined ? undefined : { requestId: ProviderRequestId(requestId) })
  }
  return new LlmError(
    `CoralBricks transport error: ${message}`,
    'TRANSPORT',
    requestId === undefined ? undefined : { requestId: ProviderRequestId(requestId) },
  )
}
