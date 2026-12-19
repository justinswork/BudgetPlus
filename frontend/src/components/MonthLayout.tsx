import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { apiGet, apiSend } from '../api/client'
import { useAuth } from '../auth/useAuth'
import { monthOf, today } from '../dates'
import { useMonth } from '../useMonth'
import { CompleteCheck, MonthPicker } from './MonthPicker'
import './PageBand.css'

const tabs = [
  { to: '/', label: 'Dashboard' },
  { to: '/transactions', label: 'Transactions' },
  { to: '/bills', label: 'Bills' },
]

type CompletedMonths = { months: string[] }

// The home view: a month picker over the pages that show one month. The month carries across them.
// A month can be marked complete once every transaction is in; complete months get a green check.
export function MonthLayout() {
  const [month, setMonth] = useMonth()
  const { getToken } = useAuth()
  const [completed, setCompleted] = useState<ReadonlySet<string> | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const search = month === monthOf(today()) ? '' : `?month=${month}`

  useEffect(() => {
    let cancelled = false
    getToken()
      .then((token) => apiGet<CompletedMonths>('/months/completed', token))
      .then((body) => {
        if (!cancelled) setCompleted(new Set(body.months))
      })
      .catch(() => {
        // Without the list the months just show no checks; the pages below still work
        if (!cancelled) setCompleted(new Set())
      })
    return () => {
      cancelled = true
    }
  }, [getToken])

  const complete = completed?.has(month) ?? false

  const toggleComplete = async () => {
    setSaving(true)
    setError(null)
    try {
      const token = await getToken()
      const body = await apiSend<CompletedMonths>(complete ? 'DELETE' : 'PUT', `/months/completed/${month}`, token)
      setCompleted(new Set(body.months))
    } catch {
      setError(complete ? "Couldn't mark this month not complete. Try again." : "Couldn't mark this month complete. Try again.")
    } finally {
      setSaving(false)
    }
  }

  const toggle = completed && (
    <button
      type="button"
      className="button month-complete-toggle"
      aria-pressed={complete}
      title={complete ? 'Every transaction is in. Click to mark it not complete.' : 'Mark this month complete once every transaction is in and categorized'}
      disabled={saving}
      onClick={toggleComplete}
    >
      <CompleteCheck />
      <span className="month-complete-toggle-label">{complete ? 'Complete' : 'Mark complete'}</span>
    </button>
  )

  return (
    <>
      <div className="page-band">
        <MonthPicker month={month} onChange={setMonth} completedMonths={completed ?? undefined} actions={toggle} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <nav aria-label="Month views" className="page-tabs">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={{ pathname: tab.to, search }} end className="page-tab">
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet />
    </>
  )
}
