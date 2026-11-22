// The forecast: a sandbox copy of the transactions ahead. It estimates what usually happens
// (paychecks, bills, regular transfers, card payoffs) from recent months, adds the user's own
// "what if" transactions, and runs each account's balance forward day by day.

import type { Account, Category, Transaction } from './api/types'
import { monthOf, shiftMonth } from './dates'

// Where a row came from: already entered with a later date, estimated from history, or typed in
export type RowKind = 'scheduled' | 'estimated' | 'whatIf'

export type ForecastRow = Transaction & {
  kind: RowKind
  // For an estimated card payoff: the card it pays off. Its amount is whatever is owed that day.
  paysOffCard?: string
}

const pad = (n: number) => String(n).padStart(2, '0')
const daysIn = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
// The given day in a month, or the month's last day when it's shorter (the 31st in February)
const dayIn = (month: string, day: number) => `${month}-${pad(Math.min(day, daysIn(month)))}`
const dayOf = (date: string) => Number(date.slice(8, 10))
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000

// How many recent full months to learn from, and how many of them something must appear in
const LOOKBACK_MONTHS = 3
const MIN_MONTHS_SEEN = 2
// An estimate is skipped when the real one already happened this close to its usual day
const ALREADY_HAPPENED_DAYS = 5

type Inputs = {
  transactions: Transaction[]
  accounts: Account[]
  categories: Category[]
  today: string
  until: string
}

// Groups the transactions that tend to repeat: each paycheck source, each monthly bill, and each
// regular transfer between two accounts. Everyday spending and other income aren't estimated.
function repeatKey(t: Transaction, categories: Map<string, Category>, cards: Set<string>): string | null {
  if (t.incomeSourceId) return `income:${t.incomeSourceId}`
  if (t.transferAccountId) return cards.has(t.transferAccountId) ? null : `transfer:${t.accountId}>${t.transferAccountId}`
  const category = t.categoryId ? categories.get(t.categoryId) : undefined
  if (category?.kind === 'BILL' && category.frequencyMonths === 1) return `bill:${category.id}`
  return null
}

// Every estimated transaction from the day after `today` through `until`
export function estimateTransactions({ transactions, accounts, categories, today, until }: Inputs): ForecastRow[] {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const cards = new Set(accounts.filter((a) => a.type === 'CREDIT_CARD').map((a) => a.id))
  const open = new Set(accounts.filter((a) => !a.closed).map((a) => a.id))
  const thisMonth = monthOf(today)
  const lookback = Array.from({ length: LOOKBACK_MONTHS }, (_, i) => shiftMonth(thisMonth, -(i + 1))) // newest first
  const ahead: string[] = []
  for (let m = thisMonth; m <= monthOf(until); m = shiftMonth(m, 1)) ahead.push(m)
  const estimates: ForecastRow[] = []
  // Ids stay the same when the fast-forward date changes, so removing or changing one sticks
  const add = (row: Omit<ForecastRow, 'id' | 'kind'>) => {
    if (row.date <= today || row.date > until) return
    const what = row.paysOffCard ?? row.categoryId ?? row.incomeSourceId ?? row.transferAccountId ?? row.description
    estimates.push({ ...row, id: `estimated:${row.accountId}:${what}:${row.date}`, kind: 'estimated' })
  }

  // Paychecks, monthly bills, and regular transfers: if one showed up in most recent months, it's
  // expected again on the same days, with the latest month's amounts and accounts
  const groups = new Map<string, Transaction[]>()
  for (const t of transactions) {
    const key = repeatKey(t, byId, cards)
    if (!key) continue
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  for (const group of groups.values()) {
    const months = lookback.filter((m) => group.some((t) => monthOf(t.date) === m))
    if (months.length < MIN_MONTHS_SEEN) continue
    const pattern = group.filter((t) => monthOf(t.date) === months[0]).sort((a, b) => a.date.localeCompare(b.date))
    const thisMonths = group.filter((t) => monthOf(t.date) === thisMonth)
    for (const month of ahead) {
      for (const t of pattern) {
        if (!open.has(t.accountId) || (t.transferAccountId && !open.has(t.transferAccountId))) continue
        const date = dayIn(month, dayOf(t.date))
        // This month, skip it if it already came (a little early or late), or is already entered
        if (month === thisMonth && thisMonths.some((real) => daysBetween(real.date, date) <= ALREADY_HAPPENED_DAYS)) continue
        const { id: _id, ...fields } = t
        add({ ...fields, date })
      }
    }
  }

  // Bills that aren't monthly: due on their next due date (and every so many months after),
  // for their estimate, from the account they were last paid from
  for (const category of categories) {
    if (category.kind !== 'BILL' || category.frequencyMonths === 1 || !category.nextDueDate || !category.budgetCents) continue
    const last = transactions.filter((t) => t.categoryId === category.id).sort((a, b) => b.date.localeCompare(a.date))[0]
    const accountId = last && open.has(last.accountId) ? last.accountId : accounts.find((a) => a.type === 'BANK' && !a.closed)?.id
    if (!accountId) continue
    for (let due = category.nextDueDate; due <= until; due = dayIn(shiftMonth(monthOf(due), category.frequencyMonths), dayOf(category.nextDueDate))) {
      add({
        date: due,
        description: category.name,
        amountCents: category.budgetCents,
        categoryId: category.id,
        accountId,
        transferAccountId: null,
        incomeSourceId: null,
        isOtherIncome: false,
      })
    }
  }

  // Card payoffs: on the day the card was last paid off, for whatever is owed by then
  for (const card of accounts.filter((a) => a.type === 'CREDIT_CARD' && !a.closed)) {
    const payoffs = transactions.filter((t) => t.transferAccountId === card.id).sort((a, b) => b.date.localeCompare(a.date))
    const months = lookback.filter((m) => payoffs.some((t) => monthOf(t.date) === m))
    if (months.length < MIN_MONTHS_SEEN || !open.has(payoffs[0].accountId)) continue
    const latest = payoffs[0]
    for (const month of ahead) {
      const date = dayIn(month, dayOf(latest.date))
      if (month === thisMonth && payoffs.some((t) => monthOf(t.date) === thisMonth && daysBetween(t.date, date) <= ALREADY_HAPPENED_DAYS)) continue
      add({
        date,
        description: latest.description,
        amountCents: 0,
        categoryId: null,
        accountId: latest.accountId,
        transferAccountId: card.id,
        incomeSourceId: null,
        isOtherIncome: false,
        paysOffCard: card.id,
      })
    }
  }

  return estimates
}

// Transactions already entered with a date after today, and up to `until`
export function scheduledTransactions(transactions: Transaction[], today: string, until: string): ForecastRow[] {
  return transactions.filter((t) => t.date > today && t.date <= until).map((t) => ({ ...t, kind: 'scheduled' as const }))
}

export type TimelineRow = ForecastRow & {
  balances: Record<string, number> // every account's balance after this row
}

export type AccountOutlook = {
  startCents: number // today, after everything dated today or before
  endCents: number
  lowestCents: number
  lowestDate: string | null // null when it never goes below where it starts
}

// Same-day order: money in first, then spending, then card payoffs (so a payoff sees the day's card use)
const sameDayOrder = (row: ForecastRow) => (row.paysOffCard ? 2 : row.amountCents < 0 || row.incomeSourceId ? 0 : 1)

// Runs every account forward through the rows. Balances start from today: each account's balance
// less anything already entered for later (those come back in as scheduled rows).
export function runForward(accounts: Account[], allTransactions: Transaction[], rows: ForecastRow[], today: string) {
  const balances: Record<string, number> = {}
  for (const a of accounts) balances[a.id] = a.balanceCents
  for (const t of allTransactions) {
    if (t.date <= today) continue
    const account = accounts.find((a) => a.id === t.accountId)
    if (account && t.date >= account.startDate) balances[t.accountId] += t.amountCents
    const to = t.transferAccountId ? accounts.find((a) => a.id === t.transferAccountId) : undefined
    if (to && t.date >= to.startDate) balances[to.id] -= t.amountCents
  }
  const outlook: Record<string, AccountOutlook> = {}
  for (const a of accounts) outlook[a.id] = { startCents: balances[a.id], endCents: balances[a.id], lowestCents: balances[a.id], lowestDate: null }

  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || sameDayOrder(a) - sameDayOrder(b))
  const timeline: TimelineRow[] = sorted.map((row) => {
    const amountCents = row.paysOffCard ? Math.max(0, -(balances[row.paysOffCard] ?? 0)) : row.amountCents
    if (row.accountId in balances) balances[row.accountId] -= amountCents
    if (row.transferAccountId && row.transferAccountId in balances) balances[row.transferAccountId] += amountCents
    for (const id of [row.accountId, row.transferAccountId]) {
      if (!id || !outlook[id]) continue
      outlook[id].endCents = balances[id]
      if (balances[id] < outlook[id].lowestCents) {
        outlook[id].lowestCents = balances[id]
        outlook[id].lowestDate = row.date
      }
    }
    return { ...row, amountCents, balances: { ...balances } }
  })
  return { timeline, outlook }
}
