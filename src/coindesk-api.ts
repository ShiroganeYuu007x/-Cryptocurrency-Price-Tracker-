export type CoinDeskPrice = {
  usd?: number
  eur?: number
  updatedISO?: string
  raw?: unknown
}

// Fetch BTC current price from CoinDesk public API
// Endpoint: https://api.coindesk.com/v1/bpi/currentprice/BTC.json
export async function fetchBTCCurrent(): Promise<CoinDeskPrice> {
  const url = 'https://api.coindesk.com/v1/bpi/currentprice/BTC.json'
  const res = await fetch(url)
  if (!res.ok) throw new Error(`CoinDesk HTTP ${res.status}`)
  const body = (await res.json()) as unknown
  const parsed = typeof body === 'object' && body !== null ? (body as { time?: { updatedISO?: string }; bpi?: { USD?: { rate_float?: number }; EUR?: { rate_float?: number } } }) : {}
  const usd = typeof parsed.bpi?.USD?.rate_float === 'number' ? parsed.bpi!.USD!.rate_float : undefined
  const eur = typeof parsed.bpi?.EUR?.rate_float === 'number' ? parsed.bpi!.EUR!.rate_float : undefined
  const updatedISO = typeof parsed.time?.updatedISO === 'string' ? parsed.time!.updatedISO : undefined
  return { usd, eur, updatedISO, raw: body }
}

