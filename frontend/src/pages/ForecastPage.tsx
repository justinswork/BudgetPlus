import { useEffect, useMemo, useRef, useState } from 'react'
import { ACCOUNT_TYPE_NAMES, formatBalance } from '../accounts'
import { apiGet } from '../api/client'
import type { Account, Category, IncomeSourceName, Transaction, TransactionInput } from '../api/types'
import { useAuth } from '../auth/useAuth'
import { AccountIcon } from '../components/AccountIcon'
import { EditTransactionRow } from '../components/EditTransactionRow'
import { TransactionForm } from '../components/TransactionForm'
import { formatDate, formatDay, monthOf, today } from '../dates'
import { estimateTransactions, runForward, scheduledTransactions, type ForecastRow, type RowKind } from '../forecast'
import { formatCents } from '../money'
import { categoryLabel, formatAmount, isIncome } from '../transactionInput'
import './ForecastPage.css'

type Loaded = { transactions: Transaction[]; accounts: Account[]; categories: Category[]; incomeSources: IncomeSourceName[] }

// "2026-11-21" plus some days
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const JUMPS = [
  { days: 14, label: '2 weeks' },
  { days: 30, label: '1 month' },
  { days: 61, label: '2 months' },
]

const KIND_LABELS: Record<RowKind, string> = { scheduled: 'Entered', estimated: 'Estimated', whatIf: 'What if' }

// Bank accounts and buckets shouldn't go below zero; a card's balance is what's owed
const goesNegative = (account: Account, cents: number) => account.type !== 'CREDIT_CARD' && cents < 0

// The forecast: a sandbox copy of the transactions ahead. It fills in what usually happens (paychecks,
// bills, transfers, card payoffs) up to a chosen date, and anything typed in here is only pretend:
// nothing is saved. Each account's balance runs forward, so it's clear whether, say, buying something
// today still leaves enough for a bill that's coming.
export function ForecastPage() {
  const { getToken } = useAuth()
  const now = today()
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [until, setUntil] = useState(addDays(now, 30))
  const [whatIfs, setWhatIfs] = useState<ForecastRow[]>([])
  // Estimated and entered rows the user took out (or changed, which turns them into what-ifs)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [balanceOf, setBalanceOf] = useState('')
  // Numbers what-ifs as they're added
  const whatIfCount = useRef(0)

  useEffect(() => {
    let current = true
    getToken()
      .then((token) =>
        Promise.all([
          apiGet<Transaction[]>('/transactions', token),
          apiGet<Account[]>('/accounts', token),
          apiGet<Category[]>(`/categories?month=${monthOf(now)}`, token),
          apiGet<IncomeSourceName[]>('/income/sources', token),
        ]),
      )
      .then(([transactions, accounts, categories, incomeSources]) => {
        if (current) setData({ transactions, accounts, categories, incomeSources })
      })
      .catch(() => {
        if (current) setError("Couldn't load your transactions. Please refresh the page.")
      })
    return () => {
      current = false
    }
  }, [getToken, now])

  const forecast = useMemo(() => {
    if (!data) return null
    const estimated = estimateTransactions({ ...data, today: now, until })
    const rows = [...scheduledTransactions(data.transactions, now, until), ...estimated, ...whatIfs.filter((w) => w.date <= until)].filter(
      (r) => !removed.has(r.id),
    )
    return runForward(data.accounts, data.transactions, rows, now)
  }, [data, now, until, whatIfs, removed])

  if (error) return <p className="error" role="alert">{error}</p>
  if (!data || !forecast) return <p className="muted">Loading…</p>

  const open = data.accounts.filter((a) => !a.closed)
  const names = { categories: data.categories, accounts: data.accounts, incomeSources: data.incomeSources }
  const shownAccount = open.find((a) => a.id === balanceOf) ?? open.find((a) => a.type === 'BANK') ?? open[0]
  const accountName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? ''
  const accountType = (id: string) => data.accounts.find((a) => a.id === id)?.type
  const problems = open.filter((a) => goesNegative(a, forecast.outlook[a.id].lowestCents))

  const asWhatIf = (input: TransactionInput): ForecastRow => ({
    id: `whatif-${(whatIfCount.current += 1)}`,
    date: input.date,
    description: input.description,
    amountCents: input.amountCents,
    categoryId: input.categoryId ?? null,
    accountId: input.accountId ?? shownAccount?.id ?? '',
    transferAccountId: input.transferAccountId ?? null,
    incomeSourceId: input.incomeSourceId ?? null,
    isOtherIncome: input.isOtherIncome ?? false,
    kind: 'whatIf',
  })
  const addWhatIf = async (input: TransactionInput) => setWhatIfs((list) => [...list, asWhatIf(input)])
  // Changing a row makes it a what-if: an estimate the user adjusted is their own pretend row now
  const saveEdit = async (row: ForecastRow, input: TransactionInput) => {
    if (row.kind === 'whatIf') setWhatIfs((list) => list.map((w) => (w.id === row.id ? { ...asWhatIf(input), id: row.id } : w)))
    else {
      setRemoved((set) => new Set(set).add(row.id))
      setWhatIfs((list) => [...list, asWhatIf(input)])
    }
    setEditingId(null)
  }
  const remove = (row: ForecastRow) => {
    if (row.kind === 'whatIf') setWhatIfs((list) => list.filter((w) => w.id !== row.id))
    else setRemoved((set) => new Set(set).add(row.id))
  }
  const startOver = () => {
    setWhatIfs([])
    setRemoved(new Set())
    setEditingId(null)
  }
  const changed = whatIfs.length > 0 || removed.size > 0

  return (
    <>
      <section className="card forecast-controls" aria-label="Fast-forward">
        <div className="field forecast-until">
          <label htmlFor="forecast-until">Fast-forward to</label>
          <input id="forecast-until" type="date" min={addDays(now, 1)} value={until} onChange={(e) => e.target.value > now && setUntil(e.target.value)} />
        </div>
        <div className="range-toggle" role="group" aria-label="Fast-forward by">
          {JUMPS.map((jump) => (
            <button key={jump.days} type="button" className="button" aria-pressed={until === addDays(now, jump.days)} onClick={() => setUntil(addDays(now, jump.days))}>
              {jump.label}
            </button>
          ))}
        </div>
        {changed && (
          <button type="button" className="link-button forecast-start-over" onClick={startOver}>
            Start over
          </button>
        )}
      </section>

      {problems.length > 0 ? (
        <ul className="forecast-warnings" aria-label="Warnings">
          {problems.map((a) => (
            <li key={a.id} className="dash-notice dash-notice--warning">
              {forecast.outlook[a.id].lowestDate
                ? `${a.name} would drop to ${formatBalance(a.type, forecast.outlook[a.id].lowestCents)} on ${formatDate(forecast.outlook[a.id].lowestDate!)}.`
                : `${a.name} is already below zero (${formatBalance(a.type, forecast.outlook[a.id].lowestCents)}).`}
            </li>
          ))}
        </ul>
      ) : (
        <p className="dash-notice forecast-ok" role="status">
          Every account stays at or above zero through {formatDate(until)}.
        </p>
      )}

      <section className="card" aria-labelledby="outlook-heading">
        <h2 id="outlook-heading">Balances</h2>
        <div className="table-scroll">
          <table className="table table-navy table-stack outlook-table">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col" className="amount">
                  Today
                </th>
                <th scope="col" className="amount">
                  Lowest
                </th>
                <th scope="col" className="amount">
                  {formatDay(until)}
                </th>
              </tr>
            </thead>
            <tbody>
              {open.map((a) => {
                const o = forecast.outlook[a.id]
                return (
                  <tr key={a.id}>
                    <td>
                      <span className="with-icon">
                        <AccountIcon type={a.type} />
                        <span>
                          {a.name}
                          <span className="visually-hidden"> ({ACCOUNT_TYPE_NAMES[a.type]})</span>
                        </span>
                      </span>
                    </td>
                    <td className="amount">{formatBalance(a.type, o.startCents)}</td>
                    <td className={goesNegative(a, o.lowestCents) ? 'amount forecast-low' : 'amount'} data-label="Lowest">
                      {o.lowestDate ? (
                        <>
                          {formatBalance(a.type, o.lowestCents)} <span className="muted small">{formatDay(o.lowestDate)}</span>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className={goesNegative(a, o.endCents) ? 'amount forecast-low' : 'amount'} data-label={`On ${formatDay(until)}`}>
                      {formatBalance(a.type, o.endCents)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <TransactionForm
        title="Add a what-if transaction"
        categories={data.categories}
        accounts={data.accounts}
        incomeSources={data.incomeSources}
        defaultDate={now}
        onSave={addWhatIf}
      />

      <section className="card" aria-label={`Transactions through ${formatDate(until)}`}>
        {forecast.timeline.length === 0 ? (
          <p className="muted">Nothing expected through {formatDate(until)}.</p>
        ) : (
          <div className="table-scroll">
            <table className="table table-navy table-stack transactions-table forecast-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Description</th>
                  <th scope="col">Account</th>
                  <th scope="col">Category</th>
                  <th scope="col" className="amount">
                    Amount
                  </th>
                  <th scope="col" className="amount">
                    <select className="header-filter" aria-label="Balance of" value={shownAccount?.id ?? ''} onChange={(e) => setBalanceOf(e.target.value)}>
                      {open.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} balance
                        </option>
                      ))}
                    </select>
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {forecast.timeline.map((row, i) => {
                  const newDay = i === 0 || forecast.timeline[i - 1].date !== row.date
                  const balance = shownAccount ? row.balances[shownAccount.id] : 0
                  const balanceCell = (
                    <td className={shownAccount && goesNegative(shownAccount, balance) ? 'amount forecast-low' : 'amount'} data-label={shownAccount ? `${shownAccount.name} balance` : 'Balance'}>
                      {shownAccount && (row.accountId === shownAccount.id || row.transferAccountId === shownAccount.id) ? (
                        formatBalance(shownAccount.type, balance)
                      ) : (
                        <span className="muted">{shownAccount && formatBalance(shownAccount.type, balance)}</span>
                      )}
                    </td>
                  )
                  if (row.id === editingId) {
                    return (
                      <EditTransactionRow
                        key={row.id}
                        transaction={row}
                        categories={data.categories}
                        accounts={data.accounts}
                        incomeSources={data.incomeSources}
                        showAccount
                        extraCell={balanceCell}
                        onSave={(input) => saveEdit(row, input)}
                        onCancel={() => setEditingId(null)}
                      />
                    )
                  }
                  const classes = [newDay && i > 0 && 'day-start', row.kind === 'whatIf' && 'forecast-what-if'].filter(Boolean).join(' ')
                  return (
                    <tr key={row.id} className={classes || undefined}>
                      <td className="transaction-date">{newDay ? formatDay(row.date) : <span className="visually-hidden">{formatDay(row.date)}</span>}</td>
                      <td>
                        {row.description}{' '}
                        <span className={`forecast-kind forecast-kind--${row.kind}`}>{KIND_LABELS[row.kind]}</span>
                      </td>
                      <td>
                        <span className="with-icon">
                          {accountType(row.accountId) && <AccountIcon type={accountType(row.accountId)!} />}
                          {accountName(row.accountId)}
                        </span>
                      </td>
                      <td>{categoryLabel(row, names) ?? <span className="muted">Uncategorized</span>}</td>
                      <td className={isIncome(row) ? 'amount amount-in' : 'amount'}>{row.paysOffCard ? formatCents(row.amountCents) : formatAmount(row)}</td>
                      {balanceCell}
                      <td className="row-actions">
                        <button type="button" className="link-button" aria-label={`Change ${row.description} on ${formatDay(row.date)}`} onClick={() => setEditingId(row.id)}>
                          Change
                        </button>
                        <button type="button" className="link-button" aria-label={`Remove ${row.description} on ${formatDay(row.date)}`} onClick={() => remove(row)}>
                          Remove
                        </button>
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
