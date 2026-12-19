import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, apiGet, apiSend } from '../api/client'
import type { FilingStatus, PaycheckPlan, PaychecksPerYear, PlanSettings } from '../api/types'
import { useAuth } from '../auth/useAuth'
import { centsToInput, formatCents, parseDollars } from '../money'
import { DEFAULT_PLAN, FILING_STATUSES, PAY_SCHEDULES, paycheckOf, TAX_YEAR } from '../paycheck'
import './PaycheckPage.css'

const MAX_SCENARIOS = 6
const SAVE_DELAY_MS = 700 // saves this long after the last change

// What's typed in, kept as text until it's saved
type ScenarioFields = { name: string; salary: string; paychecksPerYear: PaychecksPerYear; traditional: string; roth: string; insurance: string }
type Fields = {
  scenarios: ScenarioFields[]
  socialSecurity: string
  medicare: string
  filingStatus: FilingStatus
  state: string
  housing: string
}

const percentText = (value: number) => String(value)

function toFields(plan: PaycheckPlan): Fields {
  return {
    scenarios: plan.scenarios.map((s) => ({
      name: s.name,
      salary: centsToInput(s.salaryCents),
      paychecksPerYear: s.paychecksPerYear,
      traditional: percentText(s.traditional401kPercent),
      roth: percentText(s.roth401kPercent),
      insurance: s.insuranceCents ? centsToInput(s.insuranceCents) : '',
    })),
    socialSecurity: percentText(plan.rates.socialSecurityPercent),
    medicare: percentText(plan.rates.medicarePercent),
    filingStatus: plan.rates.filingStatus,
    state: percentText(plan.rates.statePercent),
    housing: plan.housingCents === null ? '' : centsToInput(plan.housingCents),
  }
}

const readPercent = (text: string) => {
  const value = Number(text.trim() === '' ? '0' : text.replace('%', ''))
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null
}

// Turns the fields into a plan, or returns the problem to show
function readFields(fields: Fields): PaycheckPlan | string {
  const scenarios = []
  for (const [i, s] of fields.scenarios.entries()) {
    const label = s.name.trim() || `Salary ${i + 1}`
    if (!s.name.trim()) return `Give salary ${i + 1} a name.`
    const salaryCents = s.salary.trim() === '' ? 0 : parseDollars(s.salary)
    if (salaryCents === null || salaryCents < 0) return `Enter ${label}'s salary like 85000 or 85,000.`
    const traditional = readPercent(s.traditional)
    const roth = readPercent(s.roth)
    if (traditional === null || roth === null) return `Enter ${label}'s 401(k) as a percent from 0 to 100.`
    const insuranceCents = s.insurance.trim() === '' ? 0 : parseDollars(s.insurance)
    if (insuranceCents === null || insuranceCents < 0) return `Enter ${label}'s insurance like 150 or 150.25.`
    scenarios.push({ name: s.name.trim(), salaryCents, paychecksPerYear: s.paychecksPerYear, traditional401kPercent: traditional, roth401kPercent: roth, insuranceCents })
  }
  const socialSecurityPercent = readPercent(fields.socialSecurity)
  const medicarePercent = readPercent(fields.medicare)
  const statePercent = readPercent(fields.state)
  if (socialSecurityPercent === null || medicarePercent === null || statePercent === null) return 'Enter each tax rate as a percent from 0 to 100.'
  const rates = { socialSecurityPercent, medicarePercent, filingStatus: fields.filingStatus, statePercent }
  const housingCents = fields.housing.trim() === '' ? null : parseDollars(fields.housing)
  if (housingCents !== null && housingCents < 0) return 'Enter the housing payment like 1500.'
  if (fields.housing.trim() !== '' && housingCents === null) return 'Enter the housing payment like 1500.'
  return { scenarios, rates, housingCents }
}

// Like readFields, but always gives something to show: anything not readable yet counts as zero
function previewOf(fields: Fields): PaycheckPlan {
  return {
    scenarios: fields.scenarios.map((s) => ({
      name: s.name,
      salaryCents: parseDollars(s.salary) ?? 0,
      paychecksPerYear: s.paychecksPerYear,
      traditional401kPercent: readPercent(s.traditional) ?? 0,
      roth401kPercent: readPercent(s.roth) ?? 0,
      insuranceCents: Math.max(0, parseDollars(s.insurance) ?? 0),
    })),
    rates: {
      socialSecurityPercent: readPercent(fields.socialSecurity) ?? 0,
      medicarePercent: readPercent(fields.medicare) ?? 0,
      filingStatus: fields.filingStatus,
      statePercent: readPercent(fields.state) ?? 0,
    },
    housingCents: parseDollars(fields.housing),
  }
}

const minus = (cents: number) => (cents === 0 ? formatCents(0) : `−${formatCents(cents)}`)
const signed = (cents: number) => (cents > 0 ? `+${formatCents(cents)}` : cents < 0 ? `−${formatCents(-cents)}` : formatCents(0))

// The paycheck calculator: the current salary next to "what if" salaries, each broken down into
// taxes, 401(k), and take-home pay per check and per month
export function PaycheckPage() {
  const { getToken } = useAuth()
  const [fields, setFields] = useState<Fields | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const unsaved = useRef<PaycheckPlan | null>(null) // a change not sent yet, to send on leaving the page

  useEffect(() => {
    let current = true
    getToken()
      .then((token) => apiGet<PlanSettings>('/plan', token))
      .then((loaded) => {
        if (current) setFields(toFields(loaded.paycheck ?? DEFAULT_PLAN))
      })
      .catch(() => {
        if (current) setError("Couldn't load your paycheck calculator. Please refresh the page.")
      })
    return () => {
      current = false
    }
  }, [getToken])

  // Saves a moment after the last change, once everything typed in makes sense
  useEffect(() => {
    if (!fields || !changed) return
    const plan = readFields(fields)
    if (typeof plan === 'string') {
      unsaved.current = null
      const timer = setTimeout(() => setError(plan), SAVE_DELAY_MS)
      return () => clearTimeout(timer)
    }
    unsaved.current = plan
    const timer = setTimeout(async () => {
      unsaved.current = null
      try {
        await apiSend('PUT', '/plan/paycheck', await getToken(), plan)
        setError(null)
      } catch (saveError) {
        setError(saveError instanceof ApiError ? saveError.message : 'Saving failed. Please try again.')
      }
    }, SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [fields, changed, getToken])

  // Leaving the page right after a change still saves it
  useEffect(
    () => () => {
      const plan = unsaved.current
      if (plan) getToken().then((token) => apiSend('PUT', '/plan/paycheck', token, plan)).catch(() => {})
    },
    [getToken],
  )

  if (!fields) return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>

  const change = (next: Fields) => {
    setFields(next)
    setChanged(true)
    setError(null)
  }
  const changeScenario = (index: number, values: Partial<ScenarioFields>) =>
    change({ ...fields, scenarios: fields.scenarios.map((s, i) => (i === index ? { ...s, ...values } : s)) })

  const addScenario = () => {
    const base = fields.scenarios[0]
    change({ ...fields, scenarios: [...fields.scenarios, { ...base, name: `What if ${fields.scenarios.length}` }] })
  }
  const removeScenario = (index: number) => change({ ...fields, scenarios: fields.scenarios.filter((_, i) => i !== index) })

  const preview = previewOf(fields)
  const checks = preview.scenarios.map((s) => paycheckOf(s, preview.rates))
  const current = checks[0]

  // A row of computed amounts, one per salary
  const row = (label: string, value: (i: number) => string, className?: string) => (
    <tr className={className}>
      <th scope="row">{label}</th>
      {checks.map((_, i) => (
        <td key={i} className="amount">
          {value(i)}
        </td>
      ))}
    </tr>
  )
  // A row of inputs, one per salary
  const inputRow = (label: string, render: (s: ScenarioFields, i: number) => ReactNode) => (
    <tr>
      <th scope="row">{label}</th>
      {fields.scenarios.map((s, i) => (
        <td key={i} className="amount">
          {render(s, i)}
        </td>
      ))}
    </tr>
  )
  const rateField = (key: 'socialSecurity' | 'medicare' | 'state', label: string) => (
    <div className="field">
      <label htmlFor={`rate-${key}`}>{label} (%)</label>
      <input
        id={`rate-${key}`}
        className="input-amount"
        inputMode="decimal"
        value={fields[key]}
        onChange={(e) => change({ ...fields, [key]: e.target.value })}
      />
    </div>
  )

  return (
    <>
      <section className="card" aria-labelledby="paycheck-heading">
        <h2 id="paycheck-heading">Paycheck</h2>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="table-scroll">
          <table className="table table-navy paycheck-table">
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">Salary</span>
                </th>
                {fields.scenarios.map((s, i) => (
                  <th key={i} scope="col" className="amount">
                    <span className="paycheck-name">
                      <input
                        className="header-filter paycheck-name-input"
                        aria-label={`Name of salary ${i + 1}`}
                        maxLength={40}
                        value={s.name}
                        onChange={(e) => changeScenario(i, { name: e.target.value })}
                      />
                      {i > 0 && (
                        <button type="button" className="paycheck-remove" aria-label={`Remove ${s.name || `salary ${i + 1}`}`} onClick={() => removeScenario(i)}>
                          ✕
                        </button>
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {inputRow('Salary per year', (s, i) => (
                <input
                  className="cell-input input-amount"
                  aria-label={`Salary for ${s.name || `salary ${i + 1}`}`}
                  inputMode="decimal"
                  value={s.salary}
                  onChange={(e) => changeScenario(i, { salary: e.target.value })}
                />
              ))}
              {inputRow('Paid', (s, i) => (
                <select
                  className="cell-input"
                  aria-label={`How often ${s.name || `salary ${i + 1}`} is paid`}
                  value={s.paychecksPerYear}
                  onChange={(e) => changeScenario(i, { paychecksPerYear: Number(e.target.value) as PaychecksPerYear })}
                >
                  {PAY_SCHEDULES.map((p) => (
                    <option key={p.perYear} value={p.perYear}>
                      {p.label}
                    </option>
                  ))}
                </select>
              ))}
              {inputRow('Traditional 401(k) %', (s, i) => (
                <input
                  className="cell-input paycheck-percent"
                  aria-label={`Traditional 401(k) percent for ${s.name || `salary ${i + 1}`}`}
                  inputMode="decimal"
                  value={s.traditional}
                  onChange={(e) => changeScenario(i, { traditional: e.target.value })}
                />
              ))}
              {inputRow('Roth 401(k) %', (s, i) => (
                <input
                  className="cell-input paycheck-percent"
                  aria-label={`Roth 401(k) percent for ${s.name || `salary ${i + 1}`}`}
                  inputMode="decimal"
                  value={s.roth}
                  onChange={(e) => changeScenario(i, { roth: e.target.value })}
                />
              ))}
              {inputRow('Insurance ($ per check)', (s, i) => (
                <input
                  className="cell-input input-amount"
                  aria-label={`Insurance per check for ${s.name || `salary ${i + 1}`}`}
                  inputMode="decimal"
                  placeholder="0"
                  value={s.insurance}
                  onChange={(e) => changeScenario(i, { insurance: e.target.value })}
                />
              ))}
              {row('Each check, before taxes', (i) => formatCents(checks[i].grossCents), 'paycheck-section')}
              {checks.some((c) => c.insuranceCents > 0) && row('Insurance', (i) => minus(checks[i].insuranceCents))}
              {row('Social Security', (i) => minus(checks[i].socialSecurityCents))}
              {row('Medicare', (i) => minus(checks[i].medicareCents))}
              {row('Federal', (i) => minus(checks[i].federalCents))}
              {row('State', (i) => minus(checks[i].stateCents))}
              {row('401(k)', (i) => minus(checks[i].retirementCents))}
              {row('Take-home per check', (i) => formatCents(checks[i].netCents), 'paycheck-total')}
              {row('Take-home per month', (i) => formatCents(checks[i].monthlyNetCents), 'paycheck-total paycheck-month')}
              {checks.length > 1 &&
                row('Compared with current', (i) => (i === 0 ? '—' : `${signed(checks[i].monthlyNetCents - current.monthlyNetCents)} a month`))}
              {preview.housingCents !== null &&
                preview.housingCents > 0 &&
                row('Housing share of take-home', (i) =>
                  checks[i].monthlyNetCents > 0 ? `${Math.round((preview.housingCents! / checks[i].monthlyNetCents) * 100)}%` : '—',
                )}
            </tbody>
          </table>
        </div>
        {fields.scenarios.length < MAX_SCENARIOS && (
          <button type="button" className="link-button" onClick={addScenario}>
            + Add a what if
          </button>
        )}
      </section>

      <section className="card" aria-labelledby="rates-heading">
        <h2 id="rates-heading">Tax rates</h2>
        <p className="muted small paycheck-rates-note">Federal tax comes from the {TAX_YEAR} tax brackets and standard deduction. The others are flat shares of each check.</p>
        <div className="form-row">
          {rateField('socialSecurity', 'Social Security')}
          {rateField('medicare', 'Medicare')}
          <div className="field">
            <label htmlFor="filing-status">Filing status</label>
            <select id="filing-status" value={fields.filingStatus} onChange={(e) => change({ ...fields, filingStatus: e.target.value as FilingStatus })}>
              {FILING_STATUSES.map((f) => (
                <option key={f.status} value={f.status}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          {rateField('state', 'State')}
          <div className="field">
            <label htmlFor="housing">Housing payment ($ a month)</label>
            <input
              id="housing"
              className="input-amount"
              inputMode="decimal"
              placeholder="Optional"
              value={fields.housing}
              onChange={(e) => change({ ...fields, housing: e.target.value })}
            />
          </div>
        </div>
      </section>
    </>
  )
}
