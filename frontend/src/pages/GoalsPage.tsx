import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ApiError, apiGet, apiSend } from '../api/client'
import type { Account, NetWorthGoal, NetWorthMonth, PlanSettings } from '../api/types'
import { useAuth } from '../auth/useAuth'
import { AccountIcon } from '../components/AccountIcon'
import { ProgressBar } from '../components/ProgressBar'
import { formatDate, formatMonth, monthOf, today } from '../dates'
import { monthlyPace, monthReached, neededPerMonth } from '../goals'
import { centsToInput, formatCents, parseDollars } from '../money'
import './GoalsPage.css'

type Loaded = { goal: NetWorthGoal | null; months: NetWorthMonth[]; accounts: Account[] }
type GoalFields = { amount: string; date: string }

// Checks a goal's amount and date, or returns the problem to show
function readGoal(fields: GoalFields): { amountCents: number; date: string | null } | string {
  const amountCents = parseDollars(fields.amount)
  if (amountCents === null || amountCents <= 0) return 'Enter the goal like 5000 or 5,000.'
  return { amountCents, date: fields.date || null }
}

const percentOf = (saved: number, goal: number) => (goal > 0 ? Math.max(0, Math.min(100, (saved / goal) * 100)) : 0)

// The amount and date inputs for a goal, with Save and Cancel
function GoalForm({ label, start, saving, onSave, onCancel }: { label: string; start: GoalFields; saving: boolean; onSave: (fields: GoalFields) => void; onCancel: () => void }) {
  const [fields, setFields] = useState(start)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSave(fields)
  }
  return (
    <form className="goal-form" onSubmit={submit} aria-label={label}>
      <div className="field">
        <label htmlFor={`${label}-amount`}>Goal ($)</label>
        <input id={`${label}-amount`} className="input-amount" inputMode="decimal" autoFocus value={fields.amount} onChange={(e) => setFields({ ...fields, amount: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={`${label}-date`}>By (optional)</label>
        <input id={`${label}-date`} type="date" value={fields.date} onChange={(e) => setFields({ ...fields, date: e.target.value })} />
      </div>
      <button type="submit" className="button button-primary" disabled={saving}>
        Save
      </button>
      <button type="button" className="link-button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  )
}

// Goals: one for net worth (like "a million by 55"), and one for each bucket (like a house down
// payment), each with how far along it is and what it takes to get there
export function GoalsPage() {
  const { getToken } = useAuth()
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null) // 'net-worth' or a bucket's id
  const [saving, setSaving] = useState(false)
  const now = today()

  const load = useCallback(async (): Promise<Loaded> => {
    const token = await getToken()
    const [settings, worth, accounts] = await Promise.all([
      apiGet<PlanSettings>('/plan', token),
      apiGet<{ months: NetWorthMonth[] }>('/plan/net-worth', token),
      apiGet<Account[]>('/accounts', token),
    ])
    return { goal: settings.netWorthGoal, months: worth.months, accounts }
  }, [getToken])

  useEffect(() => {
    let current = true
    load()
      .then((loaded) => {
        if (current) setData(loaded)
      })
      .catch(() => {
        if (current) setError("Couldn't load your goals. Please refresh the page.")
      })
    return () => {
      current = false
    }
  }, [load])

  // Sends a change, then reloads everything
  const send = async (method: 'PUT' | 'PATCH', path: string, body: unknown) => {
    setSaving(true)
    setError(null)
    try {
      await apiSend(method, path, await getToken(), body)
      setData(await load())
      setEditing(null)
    } catch (sendError) {
      setError(sendError instanceof ApiError ? sendError.message : 'Saving failed. Please try again.')
    } finally {
      setSaving(false)
    }
  }
  const saveGoal = (path: string, method: 'PUT' | 'PATCH', toBody: (goal: { amountCents: number; date: string | null }) => unknown) => (fields: GoalFields) => {
    const goal = readGoal(fields)
    if (typeof goal === 'string') return setError(goal)
    send(method, path, toBody(goal))
  }

  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>

  const nowWorth = data.months.at(-1)?.netWorthCents ?? 0
  const pace = monthlyPace(data.months)
  const buckets = data.accounts.filter((a) => a.type === 'FUND' && !a.closed)
  const bankName = (id: string | null) => data.accounts.find((a) => a.id === id)?.name
  const goal = data.goal

  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="card" aria-labelledby="worth-goal-heading">
        <h2 id="worth-goal-heading">Net worth</h2>
        {editing === 'net-worth' ? (
          <GoalForm
            label="Net worth goal"
            start={{ amount: goal ? centsToInput(goal.amountCents) : '', date: goal?.date ?? '' }}
            saving={saving}
            onSave={saveGoal('/plan/net-worth-goal', 'PUT', (g) => g)}
            onCancel={() => setEditing(null)}
          />
        ) : goal ? (
          <div className="goal">
            <div className="goal-line">
              <span className="goal-amount">
                {formatCents(nowWorth)} <span className="muted">of {formatCents(goal.amountCents)}</span>
              </span>
              <span className="muted">{goal.date ? `by ${formatDate(goal.date)}` : 'no date set'}</span>
            </div>
            <ProgressBar percent={percentOf(nowWorth, goal.amountCents)} tone={nowWorth >= goal.amountCents ? 'good' : 'neutral'} />
            <ul className="goal-notes">
              <li>{Math.round(percentOf(nowWorth, goal.amountCents))}% of the way there</li>
              {goal.date && nowWorth < goal.amountCents && (
                <li>
                  {neededPerMonth(nowWorth, goal.amountCents, now, goal.date) === null
                    ? 'The date has passed'
                    : `About ${formatCents(neededPerMonth(nowWorth, goal.amountCents, now, goal.date)!)} a month to get there by ${formatMonth(monthOf(goal.date))}`}
                </li>
              )}
              {pace !== null && nowWorth < goal.amountCents && (
                <li>
                  {monthReached(nowWorth, goal.amountCents, pace, monthOf(now))
                    ? `At your pace of ${pace >= 0 ? '+' : '−'}${formatCents(Math.abs(pace))} a month, around ${formatMonth(monthReached(nowWorth, goal.amountCents, pace, monthOf(now))!)}`
                    : 'Your net worth hasn’t grown over the last year'}
                </li>
              )}
            </ul>
            <div className="goal-actions">
              <button type="button" className="link-button" onClick={() => setEditing('net-worth')}>
                Change goal
              </button>
              <button type="button" className="link-button" onClick={() => send('PUT', '/plan/net-worth-goal', { amountCents: null })}>
                Remove goal
              </button>
            </div>
          </div>
        ) : (
          <div className="goal-empty">
            <span className="muted">{formatCents(nowWorth)} now.</span>
            <button type="button" className="link-button" onClick={() => setEditing('net-worth')}>
              + Set a net worth goal
            </button>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="bucket-goals-heading">
        <h2 id="bucket-goals-heading">Buckets</h2>
        {buckets.length === 0 ? (
          <p className="muted">Add buckets under a bank account on the Accounts page to give them goals.</p>
        ) : (
          <div className="table-scroll">
            <table className="table table-navy table-stack goals-table">
              <thead>
                <tr>
                  <th scope="col">Bucket</th>
                  <th scope="col" className="amount">
                    Saved
                  </th>
                  <th scope="col">Goal</th>
                  <th scope="col" className="amount">
                    A month to get there
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {buckets.map((bucket) => {
                  const needed = bucket.targetCents && bucket.targetDate ? neededPerMonth(bucket.balanceCents, bucket.targetCents, now, bucket.targetDate) : undefined
                  if (editing === bucket.id) {
                    return (
                      <tr key={bucket.id} className="editing-row">
                        <td colSpan={5}>
                          <GoalForm
                            label={`Goal for ${bucket.name}`}
                            start={{ amount: bucket.targetCents ? centsToInput(bucket.targetCents) : '', date: bucket.targetDate ?? '' }}
                            saving={saving}
                            onSave={saveGoal(`/accounts/${bucket.id}`, 'PATCH', (g) => ({ targetCents: g.amountCents, targetDate: g.date }))}
                            onCancel={() => setEditing(null)}
                          />
                        </td>
                      </tr>
                    )
                  }
                  return (
                    <tr key={bucket.id}>
                      <td>
                        <span className="with-icon">
                          <AccountIcon type="FUND" />
                          <span>
                            <span className="goal-bucket-name">{bucket.name}</span>
                            {bankName(bucket.parentAccountId) && <span className="muted small goal-bucket-bank">in {bankName(bucket.parentAccountId)}</span>}
                          </span>
                        </span>
                      </td>
                      <td className="amount">{formatCents(bucket.balanceCents)}</td>
                      <td className="goal-cell">
                        {bucket.targetCents ? (
                          <>
                            <div className="goal-line small">
                              <span>
                                {formatCents(bucket.targetCents)}
                                {bucket.targetDate && <span className="muted"> by {formatDate(bucket.targetDate)}</span>}
                              </span>
                              <span className="muted">{Math.round(percentOf(bucket.balanceCents, bucket.targetCents))}%</span>
                            </div>
                            <ProgressBar percent={percentOf(bucket.balanceCents, bucket.targetCents)} tone={bucket.balanceCents >= bucket.targetCents ? 'good' : 'neutral'} />
                          </>
                        ) : (
                          <span className="muted">No goal</span>
                        )}
                      </td>
                      <td className="amount stack-detail" data-label={needed ? 'Per month' : undefined}>
                        {needed === undefined ? (
                          <span className="muted goal-none">—</span>
                        ) : needed === null ? (
                          <span className="goal-late">Date has passed</span>
                        ) : needed === 0 ? (
                          <span className="goal-done">Reached</span>
                        ) : (
                          formatCents(needed)
                        )}
                      </td>
                      <td className="row-actions">
                        <button type="button" className="link-button" aria-label={`${bucket.targetCents ? 'Change' : 'Set'} goal for ${bucket.name}`} onClick={() => setEditing(bucket.id)}>
                          {bucket.targetCents ? 'Change' : 'Set goal'}
                        </button>
                        {bucket.targetCents !== null && (
                          <button
                            type="button"
                            className="link-button"
                            aria-label={`Remove goal for ${bucket.name}`}
                            onClick={() => send('PATCH', `/accounts/${bucket.id}`, { targetCents: null, targetDate: null })}
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
