import { useCallback, useEffect, useState } from 'react'
import { apiGet } from '../api/client'
import type { Asset, NetWorthMonth } from '../api/types'
import { useAuth } from '../auth/useAuth'
import { AssetsCard } from '../components/AssetsCard'
import { NetWorthChart } from '../components/NetWorthChart'
import { formatMonth } from '../dates'
import { formatCents } from '../money'
import './NetWorthPage.css'

const RANGES = [12, 36, 'all'] as const
type Range = (typeof RANGES)[number]
const rangeLabel = (range: Range) => (range === 'all' ? 'All' : range === 12 ? '1 year' : '3 years')

const signed = (cents: number) => (cents > 0 ? `+${formatCents(cents)}` : cents < 0 ? `−${formatCents(-cents)}` : formatCents(0))

type Loaded = { months: NetWorthMonth[]; assets: Asset[] }

// Net worth over time: everything in accounts plus what's owned (like a home), less what's owed on
// cards and loans, at the end of each month
export function NetWorthPage() {
  const { getToken } = useAuth()
  const [data, setData] = useState<Loaded | null>(null)
  const [range, setRange] = useState<Range>('all')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<Loaded> => {
    const token = await getToken()
    const [worth, assets] = await Promise.all([apiGet<{ months: NetWorthMonth[] }>('/plan/net-worth', token), apiGet<Asset[]>('/plan/assets', token)])
    return { months: worth.months, assets }
  }, [getToken])

  useEffect(() => {
    let current = true
    load()
      .then((loaded) => {
        if (current) setData(loaded)
      })
      .catch(() => {
        if (current) setError("Couldn't load your net worth. Please refresh the page.")
      })
    return () => {
      current = false
    }
  }, [load])

  if (error) return <p className="error" role="alert">{error}</p>
  if (!data) return <p className="muted">Loading…</p>
  const { months, assets } = data
  const assetsCard = <AssetsCard assets={assets} onChanged={async () => setData(await load())} />
  if (months.length === 0) {
    return (
      <>
        <section className="card">
          <h2>Net worth</h2>
          <p className="muted">Add your accounts on the Accounts page, or a home or loan below, to see your net worth here.</p>
        </section>
        {assetsCard}
      </>
    )
  }

  const shown = range === 'all' ? months : months.slice(-range)
  const now = months[months.length - 1]
  const start = shown[0]
  const change = now.netWorthCents - start.netWorthCents

  return (
    <>
      <section className="worth-tiles" aria-label="Net worth now">
        <div className="card worth-tile">
          <div className="worth-tile-label">Net worth</div>
          <div className="worth-tile-value">{formatCents(now.netWorthCents)}</div>
          <div className="muted small">at the end of {formatMonth(now.month)}</div>
        </div>
        <div className="card worth-tile">
          <div className="worth-tile-label">Change</div>
          <div className={`worth-tile-value ${change >= 0 ? 'worth-up' : 'worth-down'}`}>{signed(change)}</div>
          <div className="muted small">since {formatMonth(start.month)}</div>
        </div>
        <div className="card worth-tile">
          <div className="worth-tile-label">Have · Owe</div>
          <div className="worth-tile-value">
            {formatCents(now.assetsCents)} <span className="muted worth-owe">· {formatCents(now.debtsCents)}</span>
          </div>
          <div className="muted small">{assets.length > 0 ? 'accounts and assets · cards and loans' : 'in accounts · on cards'}</div>
        </div>
      </section>

      <section className="card" aria-labelledby="worth-heading">
        <div className="form-card-top">
          <h2 id="worth-heading">Net worth by month</h2>
          <div className="range-toggle" role="group" aria-label="Time range">
            {RANGES.map((option) => (
              <button key={option} type="button" className="button" aria-pressed={option === range} onClick={() => setRange(option)}>
                {rangeLabel(option)}
              </button>
            ))}
          </div>
        </div>
        <NetWorthChart months={shown} />
      </section>

      {assetsCard}
    </>
  )
}
