import { useState } from 'react'
import type { NetWorthMonth } from '../api/types'
import { monthAxisLabels, niceScale } from '../charts'
import { formatMonth } from '../dates'
import { formatCents } from '../money'
import './charts.css'

const wholeDollars = (cents: number) => {
  const text = formatCents(Math.abs(cents)).replace(/\.00$/, '')
  return cents < 0 ? `-${text}` : text
}

// A line for net worth at the end of each month, with gridlines in round dollar amounts. It can
// dip below zero (owing more than you have); then a line marks zero.
export function NetWorthChart({ months, height = 260 }: { months: NetWorthMonth[]; height?: number }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const values = months.map((m) => m.netWorthCents)
  const { top, step } = niceScale(Math.max(0, ...values))
  const lowest = Math.min(0, ...values)
  const bottom = lowest < 0 ? -Math.ceil(-lowest / step) * step : 0
  const ticks = Math.round((top - bottom) / step)
  const y = (cents: number) => ((cents - bottom) / (top - bottom)) * 100
  const x = (i: number) => (months.length === 1 ? 50 : ((i + 0.5) / months.length) * 100)
  const points = values.map((v, i) => `${x(i)},${100 - y(v)}`).join(' ')
  const labels = monthAxisLabels(months.map((m) => m.month))

  return (
    <figure className="chart">
      <div className="month-chart worth-chart" style={{ height }} aria-hidden="true">
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const cents = bottom + step * i
          return (
            <div key={i} className={cents === 0 && bottom < 0 ? 'month-chart-grid worth-zero' : 'month-chart-grid'} style={{ bottom: `${(i / ticks) * 100}%` }}>
              <span className="month-chart-tick">{wholeDollars(cents)}</span>
            </div>
          )
        })}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="worth-svg">
          <polygon className="worth-area" points={`${x(0)},${100 - y(Math.max(bottom, 0))} ${points} ${x(months.length - 1)},${100 - y(Math.max(bottom, 0))}`} />
          <polyline className="worth-line" points={points} vectorEffect="non-scaling-stroke" />
        </svg>
        {hovered !== null && (
          <span className="worth-dot" style={{ left: `${x(hovered)}%`, bottom: `${y(values[hovered])}%` }} />
        )}
        {/* Hover targets: one column per month */}
        <div className="worth-hits">
          {months.map((m, i) => (
            <span key={m.month} onPointerEnter={() => setHovered(i)} onPointerLeave={() => setHovered(null)} />
          ))}
        </div>
        {hovered !== null && (
          <div className="chart-tooltip worth-tooltip" style={{ left: `${x(hovered)}%`, bottom: `calc(${y(values[hovered])}% + 14px)` }}>
            <strong>{formatMonth(months[hovered].month)}</strong>
            <span>Have {formatCents(months[hovered].assetsCents)}</span>
            <span>Owe {formatCents(months[hovered].debtsCents)}</span>
            <span className="chart-tooltip-total">Net worth {formatCents(months[hovered].netWorthCents)}</span>
          </div>
        )}
      </div>

      <div className={`month-chart-labels${months.length > 18 ? ' by-year' : ''}${months.length > 6 ? ' many' : ''}`} aria-hidden="true">
        {months.map((m, i) => (
          <span key={m.month}>{labels[i]}</span>
        ))}
      </div>

      {/* The same numbers for screen readers */}
      <div className="visually-hidden">
        <table>
          <caption>Net worth by month</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Have</th>
              <th scope="col">Owe</th>
              <th scope="col">Net worth</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <th scope="row">{formatMonth(m.month)}</th>
                <td>{formatCents(m.assetsCents)}</td>
                <td>{formatCents(m.debtsCents)}</td>
                <td>{formatCents(m.netWorthCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
