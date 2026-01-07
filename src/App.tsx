import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { fetchBTCCurrent } from './coindesk-api'

type CoinId = 'bitcoin' | 'ethereum'

type PriceEntry = {
  usd?: number
  eur?: number
  last_updated_at?: number
}

type PriceData = Record<CoinId, PriceEntry>

const COINS: { id: CoinId; symbol: string; name: string }[] = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
]

type PricePoint = { t: number; usd?: number; eur?: number }

export default function App() {
  const [prices, setPrices] = useState<PriceData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [history, setHistory] = useState<Record<CoinId, PricePoint[]>>({ bitcoin: [], ethereum: [] })
  const [updates, setUpdates] = useState<Array<{ time: number; btcUsd?: number; ethUsd?: number }>>([])
  const intervalRef = useRef<number | null>(null)

  // CoinGecko response typing we care about
  interface CoinGeckoResponse {
    bitcoin?: { usd?: number; eur?: number; last_updated_at?: number }
    ethereum?: { usd?: number; eur?: number; last_updated_at?: number }
  }

  const fetchFromCoinGecko = useCallback(async (): Promise<PriceData> => {
    const url =
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd,eur&include_last_updated_at=true'
    const res = await fetch(url)
    if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`)
    const raw = (await res.json()) as unknown
    const parsed = typeof raw === 'object' && raw !== null ? (raw as CoinGeckoResponse) : {}

    return {
      bitcoin: {
        usd: parsed.bitcoin?.usd,
        eur: parsed.bitcoin?.eur,
        last_updated_at: parsed.bitcoin?.last_updated_at ? parsed.bitcoin.last_updated_at * 1000 : undefined,
      },
      ethereum: {
        usd: parsed.ethereum?.usd,
        eur: parsed.ethereum?.eur,
        last_updated_at: parsed.ethereum?.last_updated_at ? parsed.ethereum.last_updated_at * 1000 : undefined,
      },
    }
  }, [])

  const pushHistory = (coin: CoinId, point: PricePoint, maxLen = 30) => {
    setHistory((prev) => {
      const arr = prev[coin] ? [...prev[coin]] : []
      // dedupe: if last point timestamp is within 1s, skip
      const last = arr[arr.length - 1]
      if (last && Math.abs(last.t - point.t) < 1000) return prev
      arr.push(point)
      if (arr.length > maxLen) arr.splice(0, arr.length - maxLen)
      return { ...prev, [coin]: arr }
    })
  }

  const pushUpdateRow = (time: number, btcUsd?: number, ethUsd?: number, max = 20) => {
    setUpdates((u) => {
      // dedupe by time within 1s: avoid duplicate rows
      const first = u[0]
      if (first && Math.abs(first.time - time) < 1000) return u
      const next = [{ time, btcUsd, ethUsd }, ...u]
      if (next.length > max) next.splice(max)
      return next
    })
  }

  const fetchPrices = useCallback(async () => {
    console.debug('[App] fetchPrices: start (CoinGecko primary)')
    setLoading(true)
    setError(null)
    try {
      const geckoPromise = fetchFromCoinGecko()
      // Also call CoinDesk for BTC (preferred source for BTC if available)
      const coinDeskPromise = fetchBTCCurrent()
      let geckoData: PriceData | null = null
      let geckoErrorMsg: string | null = null
      try {
        geckoData = await geckoPromise
        console.debug('[App] CoinGecko results:', geckoData)
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e)
        console.debug('[App] CoinGecko error', m)
        geckoData = null
        geckoErrorMsg = m
      }
      let coinDeskData: import('./coindesk-api').CoinDeskPrice | null = null
      let coinDeskErrorMsg: string | null = null
      try {
        coinDeskData = await coinDeskPromise
        console.debug('[App] CoinDesk BTC results:', coinDeskData)
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e)
        console.debug('[App] CoinDesk error', m)
        coinDeskData = null
        coinDeskErrorMsg = m
      }

      const btcLastUpdated = coinDeskData?.updatedISO ? Date.parse(String(coinDeskData.updatedISO)) : geckoData?.bitcoin?.last_updated_at

      const combined: PriceData = {
        bitcoin: {
          usd: coinDeskData?.usd ?? geckoData?.bitcoin?.usd,
          eur: coinDeskData?.eur ?? geckoData?.bitcoin?.eur,
          last_updated_at: btcLastUpdated,
        },
        ethereum: {
          usd: geckoData?.ethereum?.usd,
          eur: geckoData?.ethereum?.eur,
          last_updated_at: geckoData?.ethereum?.last_updated_at,
        },
      }

      setPrices(combined)
      const now = Date.now()
      setLastUpdated(now)

      // update history and table
      pushHistory('bitcoin', { t: now, usd: combined.bitcoin.usd, eur: combined.bitcoin.eur })
      pushHistory('ethereum', { t: now, usd: combined.ethereum.usd, eur: combined.ethereum.eur })
      pushUpdateRow(now, combined.bitcoin.usd, combined.ethereum.usd)

      // If both sources failed (CoinDesk for BTC and CoinGecko), try cache fallback; otherwise persist results
      if (!coinDeskData && !geckoData) {
        const details = [] as string[]
        if (coinDeskErrorMsg) details.push(`CoinDesk: ${coinDeskErrorMsg}`)
        if (geckoErrorMsg) details.push(`CoinGecko: ${geckoErrorMsg}`)
        const msg = details.length > 0 ? `ไม่สามารถดึงข้อมูลราคาได้จากแหล่งข้อมูลใด ๆ (${details.join('; ')})` : 'ไม่สามารถดึงข้อมูลราคาได้จากแหล่งข้อมูลใด ๆ'
        const cacheRaw = localStorage.getItem('crypto_prices_cache')
        if (cacheRaw) {
          try {
            const cached = JSON.parse(cacheRaw) as { prices?: PriceData; ts?: number }
            if (cached?.prices) {
              setPrices(cached.prices)
              setError(msg + ' — กำลังแสดงข้อมูลเก่าจากแคช')
              return
            }
          } catch (e) {
            // ignore JSON parse errors in cache
          }
        }
        setError(msg)
        return
      }

      // persist combined to cache for offline/error fallback
      try {
        localStorage.setItem('crypto_prices_cache', JSON.stringify({ prices: combined, ts: now }))
      } catch (e) {
        // ignore localStorage errors (quota, disabled)
      }
    } catch (err: unknown) {
      if (err instanceof Error) setError(err.message)
      else setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [fetchFromCoinGecko])

  useEffect(() => {
    // initial fetch
    fetchPrices()
    // auto-update every 60s
    if (intervalRef.current == null) {
      intervalRef.current = window.setInterval(() => {
        fetchPrices()
      }, 60_000)
    }

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [fetchPrices])

  function fmt(value?: number, currency: 'USD' | 'EUR' = 'USD') {
    if (value == null) return '—'
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        maximumFractionDigits: 2,
      }).format(value)
    } catch {
      return String(value)
    }
  }

  function lastUpdatedText() {
    if (!lastUpdated) return 'ยังไม่อัปเดต'
    return `อัปเดตล่าสุด: ${new Date(lastUpdated).toLocaleTimeString()}`
  }

  // Small inline sparkline chart using SVG
  function Sparkline({ points, color = '#646cff', strokeWidth = 3 }: { points: PricePoint[]; color?: string; strokeWidth?: number }) {
    const w = 300
    const h = 80
    if (!points || points.length === 0) return <svg width={w} height={h} />
    const vals = points.map((p) => (p.usd ?? 0))
    const max = Math.max(...vals)
    const min = Math.min(...vals)
    const range = max - min || 1
    const step = w / Math.max(1, points.length - 1)
    const d = points
      .map((p, i) => {
        const x = i * step
        const y = h - ((p.usd ?? 0) - min) / range * (h - 8) - 4
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`
      })
      .join(' ')
    const last = points[points.length - 1]
    const firstVal = points[0]?.usd ?? undefined
    const lastVal = last?.usd ?? undefined
    const pct = firstVal && lastVal ? ((lastVal - firstVal) / Math.abs(firstVal)) * 100 : undefined
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="sparkline">
        <defs>
          <linearGradient id={`g1-${color.replace('#','')}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.18" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${d} L ${w} ${h} L 0 ${h} Z`} fill={`url(#g1-${color.replace('#','')})`} stroke="none" />
        <path d={d} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />
        <text x={6} y={16} fontSize={13} fill="#e6eef8" className="sparkline-last">
          {last?.usd ? fmt(last.usd, 'USD') : '—'}
        </text>
        {pct !== undefined && (
          <text x={6} y={32} fontSize={12} className={pct >= 0 ? 'pct-up' : 'pct-down'}>
            {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
          </text>
        )}
      </svg>
    )
  }

  // compute percent change for a coin from earliest history point to latest
  function percentChange(coin: CoinId) {
    const pts = history[coin]
    if (!pts || pts.length < 2) return undefined
    const first = pts[0].usd
    const last = pts[pts.length - 1].usd
    if (first == null || last == null) return undefined
    return ((last - first) / Math.abs(first)) * 100
  }

  return (
    <div className="app">
      <header className="header">
        <h1>ตัวติดตามราคาเงินดิจิทัล</h1>
        <div className="controls">
          <button className="update-btn" onClick={() => fetchPrices()} disabled={loading}>
            {loading ? 'กำลังอัปเดต…' : 'อัปเดตราคา'}
          </button>
          <div className="last-update">{lastUpdatedText()}</div>
        </div>
      </header>

      <main>
        {error && <div className="error">เกิดข้อผิดพลาด: {error}</div>}

        <div className="crypto-cards">
          {COINS.map((c) => {
            const entry = prices?.[c.id]
            const points = history[c.id] ?? []
            return (
              <article key={c.id} className="card">
                <h2>
                  {c.name} <small>({c.symbol})</small>
                </h2>
                <div className="chart-row">
                  <Sparkline points={points} color={c.id === 'bitcoin' ? '#f59e0b' : '#6366f1'} strokeWidth={3} />
                  <div className="price-block">
                    <div className="big-price">
                      <div className="big-amount">{fmt(entry?.usd, 'USD')}</div>
                      <div className={`big-pct ${percentChange(c.id) !== undefined ? (percentChange(c.id)! >= 0 ? 'up' : 'down') : ''}`}>
                        {percentChange(c.id) !== undefined ? `${percentChange(c.id)!.toFixed(2)}%` : ''}
                      </div>
                    </div>
                    <div className="price small">EUR: <span className="amount">{fmt(entry?.eur, 'EUR')}</span></div>
                  </div>
                </div>
              </article>
            )
          })}
        </div>

        <section className="history">
          <h3>ประวัติการอัปเดตราคา (ล่าสุด)</h3>
          <table className="history-table">
            <thead>
              <tr>
                <th>เวลา</th>
                <th>BTC (USD)</th>
                <th>ETH (USD)</th>
              </tr>
            </thead>
            <tbody>
              {updates.map((u) => (
                <tr key={u.time}>
                  <td>{new Date(u.time).toLocaleTimeString()}</td>
                  <td>{fmt(u.btcUsd, 'USD')}</td>
                  <td>{fmt(u.ethUsd, 'USD')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>

      <footer className="attribution">ข้อมูลเรียลไทม์จาก CoinGecko (primary) — มีการเก็บแคชเมื่อออฟไลน์</footer>
    </div>
  )
}
