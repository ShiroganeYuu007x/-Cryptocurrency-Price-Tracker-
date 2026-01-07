export type AlphaRate = {
  rate?: number
  lastRefreshed?: string
  raw?: unknown
}

const DEFAULT_API_KEY = '05FOY45P6QZP6H1Q'
// Prefer Vite env var VITE_ALPHA_KEY if provided
let API_KEY = DEFAULT_API_KEY
// Use a safe typed view of import.meta.env if available
const meta = (typeof import.meta !== 'undefined' ? (import.meta as unknown) : undefined) as
  | { env?: { VITE_ALPHA_KEY?: string } }
  | undefined
if (meta?.env && typeof meta.env.VITE_ALPHA_KEY === 'string') {
  API_KEY = meta.env.VITE_ALPHA_KEY
}

/**
 * Fetch real-time crypto-to-fiat rate from Alpha Vantage using CURRENCY_EXCHANGE_RATE
 * Example: https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=BTC&to_currency=USD&apikey=APIKEY
 */
export async function fetchAlphaVantageRate(symbol: string, market = 'USD'): Promise<AlphaRate> {
  const url = `https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=${encodeURIComponent(
    symbol,
  )}&to_currency=${encodeURIComponent(market)}&apikey=${API_KEY}`

  const res = await fetch(url)
  if (!res.ok) throw new Error(`AlphaVantage HTTP ${res.status}`)
  const body = (await res.json()) as unknown

  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    const note = typeof b['Note'] === 'string' ? String(b['Note']) : undefined
    const errMsg = typeof b['Error Message'] === 'string' ? String(b['Error Message']) : undefined
    const info = typeof b['Information'] === 'string' ? String(b['Information']) : undefined
    if (note || errMsg || info) {
      const msg = note ?? errMsg ?? info ?? 'AlphaVantage error'
      throw new Error(String(msg))
    }

    const payload = b['Realtime Currency Exchange Rate'] ?? b['Realtime Currency Exchange Rate\n'] ?? null
    if (payload && typeof payload === 'object') {
      const p = payload as Record<string, unknown>
      const rateStr = p['5. Exchange Rate']
      const last = p['6. Last Refreshed']
      const rate = typeof rateStr === 'string' ? Number(rateStr) : typeof rateStr === 'number' ? rateStr : undefined
      return { rate, lastRefreshed: typeof last === 'string' ? last : undefined, raw: body }
    }
  }

  throw new Error('AlphaVantage: unexpected response shape')
}
