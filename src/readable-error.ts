/**
 * Readable error text for the settings page AND the Host-side failure paths.
 *
 * Ported from dsh-commandcode-provider (MIT).
 *
 * @module dsh-coralbricks-provider/readable-error
 */

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error !== null && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message !== '') return message
    try {
      return JSON.stringify(error) ?? Object.prototype.toString.call(error)
    } catch {
      return Object.prototype.toString.call(error)
    }
  }
  return String(error)
}

/** Turn a caught value into readable text, redacting URLs and secret headers. */
export function readableErrorText(error: unknown): string {
  return messageOf(error)
    .replace(/https?:\/\/[^\s"'<>]+/gi, address => {
      try {
        const url = new URL(address)
        return url.username || url.password || url.search || url.hash ? url.origin : address
      } catch { return '[URL]' }
    })
    .replace(/\b(authorization|proxy-authorization|x-api-key|api[_-]?key|access_token)["']?\s*[:=]\s*["']?(?:bearer\s+|basic\s+)?[^\s"',}]+/gi, '$1 [redacted]')
    .replace(/\b(bearer)\s+[^\s"',}]+/gi, '$1 [redacted]')
}
