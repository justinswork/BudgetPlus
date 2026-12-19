import { describe, expect, it } from 'vitest'
import type { Account, Category, Transaction } from './api/types'
import { estimateTransactions, runForward, scheduledTransactions, type ForecastRow } from './forecast'
import { makeCategory } from './test/factories'

const account = (id: string, type: Account['type'], balanceCents: number): Account => ({
  id,
  name: id,
  type,
  startingBalanceCents: 0,
  startDate: '2026-01-01',
  closed: false,
  parentAccountId: null,
  targetCents: null,
  targetDate: null,
  balanceCents,
})
const checking = account('checking', 'BANK', 300000)
const visa = account('visa', 'CREDIT_CARD', -40000)
const carFund = account('car-fund', 'FUND', 50000)
const accounts = [checking, visa, carFund]

const rent = makeCategory({ id: 'rent', name: 'Rent', kind: 'BILL' })
const groceries = makeCategory({ id: 'groceries', name: 'Groceries', kind: 'EXPENSE' })
const insurance: Category = makeCategory({ id: 'insurance', name: 'Car insurance', kind: 'BILL', frequencyMonths: 6, nextDueDate: '2026-12-15', budgetCents: 56000 })
const categories = [rent, groceries, insurance]

let n = 0
const tx = (date: string, amountCents: number, fields: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`,
  date,
  description: fields.description ?? 'X',
  amountCents,
  categoryId: null,
  accountId: 'checking',
  transferAccountId: null,
  incomeSourceId: null,
  isOtherIncome: false,
  ...fields,
})
const paycheck = (date: string) => tx(date, -250000, { description: 'Paycheck', incomeSourceId: 'job' })
const rentPaid = (date: string) => tx(date, 120000, { description: 'Rent', categoryId: 'rent' })
const payoff = (date: string, cents: number) => tx(date, cents, { description: 'Pay off Visa', transferAccountId: 'visa' })

// Three months of paychecks on the 15th and last day, rent on the 1st, and the Visa paid on the 25th
const history = ['2026-08', '2026-09', '2026-10'].flatMap((m) => [
  paycheck(`${m}-15`),
  paycheck(`${m}-${m === '2026-09' ? '30' : '31'}`),
  rentPaid(`${m}-01`),
  payoff(`${m}-25`, 30000),
  tx(`${m}-10`, 8000, { description: 'Meijer', categoryId: 'groceries', accountId: 'visa' }),
])

const estimate = (transactions: Transaction[], until = '2026-12-31', today = '2026-11-21') =>
  estimateTransactions({ transactions, accounts, categories, today, until })

describe('estimateTransactions', () => {
  it('expects paychecks, monthly bills, and card payoffs on their usual days, but not everyday spending', () => {
    const rows = estimate(history)

    expect(rows.map((r) => [r.date, r.description])).toEqual(
      expect.arrayContaining([
        ['2026-11-30', 'Paycheck'], // November 30th: the 31st doesn't exist
        ['2026-12-15', 'Paycheck'],
        ['2026-12-31', 'Paycheck'],
        ['2026-12-01', 'Rent'],
        ['2026-11-25', 'Pay off Visa'],
        ['2026-12-25', 'Pay off Visa'],
      ]),
    )
    expect(rows.some((r) => r.description === 'Meijer')).toBe(false)
  })

  it('skips what already happened this month, even a few days early', () => {
    const rows = estimate([...history, paycheck('2026-11-14'), rentPaid('2026-11-01')])

    expect(rows.filter((r) => r.description === 'Paycheck' && r.date.startsWith('2026-11')).map((r) => r.date)).toEqual(['2026-11-30'])
    expect(rows.filter((r) => r.description === 'Rent').map((r) => r.date)).toEqual(['2026-12-01'])
  })

  it('needs something to show up in at least two recent months', () => {
    const rows = estimate([tx('2026-10-05', 9900, { description: 'Gym', categoryId: 'rent' })])
    expect(rows).toEqual(expect.not.arrayContaining([expect.objectContaining({ description: 'Gym' })]))
  })

  it('expects a bill that is not monthly on its next due date, from the account it was last paid from', () => {
    const rows = estimate([tx('2026-06-15', 56000, { categoryId: 'insurance', accountId: 'car-fund' })])

    expect(rows.find((r) => r.categoryId === 'insurance')).toMatchObject({ date: '2026-12-15', amountCents: 56000, accountId: 'car-fund' })
  })

  it('only looks ahead to the fast-forward date', () => {
    const rows = estimate(history, '2026-11-28')
    expect(rows.every((r) => r.date > '2026-11-21' && r.date <= '2026-11-28')).toBe(true)
  })
})

describe('runForward', () => {
  const row = (fields: Partial<ForecastRow>): ForecastRow => ({ ...tx('2026-11-22', 0), kind: 'whatIf', ...fields })

  it('runs each balance forward, paying a card off for whatever is owed by then', () => {
    const rows = [
      row({ date: '2026-11-22', description: 'TV', amountCents: 79900, accountId: 'visa' }),
      row({ date: '2026-11-25', description: 'Pay off Visa', amountCents: 0, transferAccountId: 'visa', paysOffCard: 'visa', kind: 'estimated' }),
      row({ date: '2026-11-30', description: 'Paycheck', amountCents: -250000, incomeSourceId: 'job', kind: 'estimated' }),
    ]

    const { timeline, outlook } = runForward(accounts, [], rows, '2026-11-21')

    expect(timeline[1].amountCents).toBe(119900) // $400 already owed plus the $799 TV
    expect(timeline.map((r) => r.balances.checking)).toEqual([300000, 180100, 430100])
    expect(outlook.checking).toEqual({ startCents: 300000, endCents: 430100, lowestCents: 180100, lowestDate: '2026-11-25' })
    expect(outlook.visa.endCents).toBe(0)
  })

  it('starts from today, leaving out what is already entered for later', () => {
    const later = tx('2026-12-01', 120000, { description: 'Rent' })
    const withLater = { ...checking, balanceCents: 180000 } // the balance already counts the rent

    const { outlook } = runForward([withLater], [later], scheduledTransactions([later], '2026-11-21', '2026-12-31'), '2026-11-21')

    expect(outlook.checking).toMatchObject({ startCents: 300000, endCents: 180000 })
  })
})
