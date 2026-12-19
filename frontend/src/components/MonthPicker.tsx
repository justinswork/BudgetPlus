import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatMonth, formatShortMonth, monthOf, shiftMonth, today } from '../dates'
import './MonthPicker.css'

type Props = {
  month: string // YYYY-MM
  onChange: (month: string) => void
  // Months marked complete; each gets a green check, in the title and the calendar
  completedMonths?: ReadonlySet<string>
  // Shown after the arrows, such as the button that marks the month complete
  actions?: ReactNode
}

// A green check in a circle, for a month marked complete
export function CompleteCheck({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="10" fill="currentColor" />
      <path d="M5.5 10.5 8.5 13.5 14.5 7" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const MONTH_NUMBERS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']

// ‹ November 2026 › with a calendar of months under the name, to jump straight to one
export function MonthPicker({ month, onChange, completedMonths, actions }: Props) {
  const thisMonth = monthOf(today())
  const [open, setOpen] = useState(false)
  // The year the calendar is showing, which can differ from the chosen month's
  const [year, setYear] = useState(Number(month.slice(0, 4)))
  const ref = useRef<HTMLDivElement>(null)

  // Close when clicking anywhere else or pressing Escape
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const toggle = () => {
    setYear(Number(month.slice(0, 4)))
    setOpen((o) => !o)
  }

  const pick = (next: string) => {
    setOpen(false)
    onChange(next)
  }

  return (
    <div className="month-picker" ref={ref}>
      <button type="button" className="button month-picker-arrow" aria-label="Previous month" onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </button>
      <h1 className="month-picker-title">
        <button type="button" className="month-picker-name" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
          {formatMonth(month)}
          {completedMonths?.has(month) && (
            <span className="month-picker-complete" title="This month is complete">
              <CompleteCheck />
              <span className="visually-hidden">, complete</span>
            </span>
          )}
          <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h1>
      <button type="button" className="button month-picker-arrow" aria-label="Next month" onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </button>
      {actions}

      {open && (
        <div className="month-calendar" role="dialog" aria-label="Pick a month">
          <div className="month-calendar-year">
            <button type="button" className="link-button" aria-label="Previous year" onClick={() => setYear(year - 1)}>
              ‹
            </button>
            <strong>{year}</strong>
            <button type="button" className="link-button" aria-label="Next year" onClick={() => setYear(year + 1)}>
              ›
            </button>
          </div>
          <div className="month-calendar-grid">
            {MONTH_NUMBERS.map((number) => {
              const value = `${year}-${number}`
              const complete = completedMonths?.has(value) ?? false
              const classes = ['month-calendar-month', value === month && 'chosen', value === thisMonth && 'current', complete && 'complete']
              return (
                <button
                  key={value}
                  type="button"
                  className={classes.filter(Boolean).join(' ')}
                  aria-label={complete ? `${formatMonth(value)}, complete` : formatMonth(value)}
                  aria-pressed={value === month}
                  onClick={() => pick(value)}
                >
                  {formatShortMonth(value)}
                  {complete && <CompleteCheck className="month-calendar-check" />}
                </button>
              )
            })}
          </div>
          <button type="button" className="button month-calendar-today" onClick={() => pick(thisMonth)}>
            This month
          </button>
        </div>
      )}
    </div>
  )
}
