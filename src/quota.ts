/**
 * CoralBricks prepaid balance (`GET /v1/quota`).
 *
 * Response shape:
 * `{"object":"credits","currency":"USD","balance":34.14,"balance_cents":3420,"pending_charge_cents":6}`
 *
 * @module dsh-coralbricks-provider/quota
 */

import { attributionHeaders } from '@deepseek-ai/dsh-llm'

/** One key's remaining prepaid balance. */
export interface CoralQuota {
  currency: string
  /** Effective remaining USD (prepaid balance minus pending spend). */
  balance: number
  balanceCents?: number
  pendingChargeCents?: number
  fetchedAt: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Parse one `/v1/quota` body. */
export function parseQuota(body: unknown, fetchedAt = Date.now()): CoralQuota {
  if (!isRecord(body)) throw new Error('CoralBricks quota response is not an object')
  const balance = finite(body.balance)
  if (balance === undefined) throw new Error('CoralBricks quota response has no numeric balance')
  const currency = typeof body.currency === 'string' && body.currency !== '' ? body.currency : 'USD'
  const balanceCents = finite(body.balance_cents)
  const pendingChargeCents = finite(body.pending_charge_cents)
  return {
    currency,
    balance,
    ...(balanceCents === undefined ? {} : { balanceCents }),
    ...(pendingChargeCents === undefined ? {} : { pendingChargeCents }),
    fetchedAt,
  }
}

/** Fetch the calling key's remaining prepaid balance. */
export async function fetchQuota(
  apiBase: string,
  apiKey: string,
  options: { fetch?: typeof fetch; signal?: AbortSignal; now?: () => number } = {},
): Promise<CoralQuota> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeout = AbortSignal.timeout(15_000)
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout])
  const response = await fetchImpl(`${apiBase}/quota`, {
    method: 'GET',
    headers: {
      ...attributionHeaders(),
      accept: 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    signal,
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`CoralBricks quota request answered HTTP ${response.status}${text === '' ? '' : `: ${text.slice(0, 300)}`}`)
  }
  const body: unknown = await response.json()
  return parseQuota(body, options.now?.() ?? Date.now())
}
