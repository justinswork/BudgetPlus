import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.ts'
import { parseBackup, type Backup } from './backup.ts'
import { fakeDependencies, testUser, VALID_TOKEN } from './test/fakes.ts'

const valid = {
  format: 'budget-plus-backup',
  version: 2,
  exportedAt: '2026-11-13T21:04:00.000Z',
  income: {
    sources: [
      { name: 'Job', amounts: [{ month: '2026-09', amountCents: 300000 }, { month: '2026-03', amountCents: 280000 }] },
      { name: 'Side gig', amounts: [{ month: '2026-06', amountCents: 50000 }] },
    ],
    other: [{ month: '2026-09', amountCents: 150000 }],
  },
  categories: [
    { name: 'Rent', kind: 'BILL', budgetCents: 120000, createdOn: '2026-09-01' },
    { name: 'Car insurance', kind: 'BILL', budgetCents: 60000, frequencyMonths: 6, nextDueDate: '2027-03-15', createdOn: '2026-03-01' },
    { name: 'Groceries', kind: 'EXPENSE', budgetType: 'PERCENT_OF_INCOME', budgetPercent: 12, createdOn: '2026-09-01' },
    { name: 'Savings', kind: 'EXPENSE', budgetType: 'REMAINDER', createdOn: '2026-09-01' },
  ],
  transactions: [
    { date: '2026-09-01', description: 'Landlord', amountCents: 120000, category: 'Rent' },
    { date: '2026-09-15', description: 'Progressive', amountCents: 60000, category: 'Car insurance' },
    { date: '2026-09-16', description: 'Coffee', amountCents: 450, category: null },
  ],
}

const withChanges = (changes: Record<string, unknown>) => ({ ...valid, ...changes })

describe('parseBackup', () => {
  it('accepts a valid backup, filling in budget defaults the same way the app does', () => {
    const backup = parseBackup(valid)

    expect(backup.categories[0]).toEqual({
      name: 'Rent',
      kind: 'BILL',
      frequencyMonths: 1,
      nextDueDate: null,
      createdOn: '2026-09-01',
      // An older backup's one budget starts in the month the category was added
      budgets: [{ month: '2026-09', stopped: false, budgetType: 'FIXED', budgetCents: 120000, budgetPercent: null }],
    })
    expect(backup.transactions).toHaveLength(3)
    // Amounts come back oldest first
    expect(backup.income.sources[0].amounts.map((a) => a.month)).toEqual(['2026-03', '2026-09'])
  })

  it("turns a version 1 backup's single income into a source starting with its earliest data", () => {
    const { income: _income, ...version1 } = valid
    const backup = parseBackup({ ...version1, version: 1, monthlyIncomeCents: 400000 })

    expect(backup.version).toBe(7)
    // The car insurance category was added in March 2026, before any transaction
    expect(backup.income).toEqual({ sources: [{ name: 'Income', amounts: [{ month: '2026-03', amountCents: 400000 }] }], other: [] })
  })

  it('reads a version 3 budget history', () => {
    const backup = parseBackup({
      ...valid,
      version: 3,
      categories: [
        {
          name: 'Groceries',
          kind: 'EXPENSE',
          createdOn: '2026-01-04',
          budgets: [
            { month: '2026-01', budgetCents: 40000 },
            { month: '2026-06', budgetType: 'PERCENT_OF_INCOME', budgetPercent: 12 },
            { month: '2026-09', stopped: true },
          ],
        },
      ],
      transactions: [],
    })

    expect(backup.categories[0].budgets).toEqual([
      { month: '2026-01', stopped: false, budgetType: 'FIXED', budgetCents: 40000, budgetPercent: null },
      { month: '2026-06', stopped: false, budgetType: 'PERCENT_OF_INCOME', budgetCents: null, budgetPercent: 12 },
      { month: '2026-09', stopped: true, budgetType: 'FIXED', budgetCents: null, budgetPercent: null },
    ])
  })

  it('checks the one-remainder rule in each month of a version 3 history', () => {
    const categories = [
      { name: 'A', kind: 'EXPENSE', budgets: [{ month: '2026-01', budgetType: 'REMAINDER' }, { month: '2026-05', stopped: true }] },
      { name: 'B', kind: 'EXPENSE', budgets: [{ month: '2026-03', budgetType: 'REMAINDER' }] },
    ]

    expect(() => parseBackup({ ...valid, version: 3, categories, transactions: [] })).toThrow('2026-03: Only one category can be the remainder')
  })

  it("puts an older backup's transactions in a Checking account starting on the first transaction's day", () => {
    const backup = parseBackup(valid)

    expect(backup.accounts).toEqual([{ name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2026-09-01', closed: false, inAccount: null, targetCents: null, targetDate: null }])
    expect(backup.transactions.every((t) => t.account === 'Checking')).toBe(true)
  })

  it('reads which bank account each version 5 bucket is in', () => {
    const accounts = [
      { name: 'Savings', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01', inAccount: null },
      { name: 'Fun money', type: 'FUND', startingBalanceCents: 50000, startDate: '2026-01-01', inAccount: 'Savings' },
    ]

    const backup = parseBackup({ ...valid, version: 5, categories: [], accounts, transactions: [] })

    expect(backup.accounts.map((a) => [a.name, a.inAccount])).toEqual([['Savings', null], ['Fun money', 'Savings']])
  })

  it("reads version 6 bucket goals and the Plan tab's settings", () => {
    const accounts = [
      { name: 'Savings', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01', inAccount: null },
      { name: 'House', type: 'FUND', startingBalanceCents: 0, startDate: '2026-01-01', inAccount: 'Savings', targetCents: 4_000_000, targetDate: '2028-06-01' },
    ]
    const paycheck = {
      scenarios: [{ name: 'Current', salaryCents: 10_100_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 5, insuranceCents: 0 }],
      rates: { socialSecurityPercent: 6.2, medicarePercent: 1.45, filingStatus: 'SINGLE', statePercent: 4.25 },
      housingCents: null,
    }
    const assets = [{ name: 'Home', kind: 'OWN', closed: false, values: [{ date: '2024-05-01', valueCents: 30_000_000 }, { date: '2026-01-01', valueCents: 34_000_000 }] }]
    const plan = { paycheck, netWorthGoal: { amountCents: 100_000_000, date: null }, assets }

    const backup = parseBackup({ ...valid, version: 6, categories: [], accounts, transactions: [], plan })

    expect(backup.accounts[1]).toMatchObject({ targetCents: 4_000_000, targetDate: '2028-06-01' })
    expect(backup.plan).toEqual(plan)
  })

  it('reads version 7 complete months, oldest first', () => {
    const backup = parseBackup({ ...valid, version: 7, categories: [], accounts: [], transactions: [], completedMonths: ['2026-11', '2019-01'] })

    expect(backup.completedMonths).toEqual(['2019-01', '2026-11'])
  })

  it('reads an older backup with no complete months', () => {
    expect(parseBackup({ ...valid, version: 6, categories: [], accounts: [], transactions: [] }).completedMonths).toEqual([])
  })

  it('reads an older backup with no Plan settings', () => {
    expect(parseBackup({ ...valid, version: 4, categories: [], accounts: [], transactions: [] }).plan).toEqual({ paycheck: null, netWorthGoal: null, assets: [] })
  })

  it('reads version 4 accounts', () => {
    const accounts = [
      { name: 'Checking', type: 'BANK', startingBalanceCents: 724367, startDate: '2026-01-01' },
      { name: 'Amazon Card', type: 'CREDIT_CARD', startingBalanceCents: -20000, startDate: '2026-01-01', closed: true },
    ]
    const transactions = [
      { date: '2026-09-16', description: 'Books', amountCents: 4000, category: null, account: 'Amazon Card' },
      { date: '2026-09-20', description: 'Pay off card', amountCents: 4000, category: null, account: 'Checking', transferTo: 'Amazon Card' },
      { date: '2026-09-15', description: 'Paycheck', amountCents: -300000, category: null, account: 'Checking', incomeSource: 'Job' },
      { date: '2026-09-25', description: 'Bonus', amountCents: -50000, category: null, account: 'Checking', otherIncome: true },
    ]

    const backup = parseBackup({ ...valid, version: 4, categories: [], accounts, transactions })

    const none = { inAccount: null, targetCents: null, targetDate: null }
    expect(backup.accounts).toEqual([{ ...accounts[0], closed: false, ...none }, { ...accounts[1], ...none }])
    expect(backup.transactions.map((t) => [t.account, t.transferTo])).toEqual([['Amazon Card', null], ['Checking', 'Amazon Card'], ['Checking', null], ['Checking', null]])
    expect(backup.transactions.map((t) => [t.incomeSource, t.otherIncome])).toEqual([[null, false], [null, false], ['Job', false], [null, true]])
  })

  it.each([
    ['not a backup', { hello: 'world' }, "This isn't a Budget+ backup file"],
    ['a newer version', withChanges({ version: 8 }), 'This backup is version 8; only versions 1 to 7 can be restored'],
    ['complete months that are not a list', withChanges({ version: 7, categories: [], transactions: [], accounts: [], completedMonths: '2026-11' }), 'The backup has no list of complete months'],
    ['a complete month that is not a month', withChanges({ version: 7, categories: [], transactions: [], accounts: [], completedMonths: ['2026-13'] }), 'Complete month 1 must be a month like 2026-10'],
    ['a month marked complete twice', withChanges({ version: 7, categories: [], transactions: [], accounts: [], completedMonths: ['2026-11', '2026-11'] }), 'A month is marked complete twice'],
    ['a goal on a bank account', withChanges({ version: 6, categories: [], transactions: [], accounts: [{ name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01', targetCents: 500 }] }), 'Account 1: Only a bucket can have a goal'],
    ['an asset with no values', withChanges({ version: 6, categories: [], transactions: [], accounts: [], plan: { assets: [{ name: 'Home', kind: 'OWN', values: [] }] } }), 'Plan: Asset "Home": needs at least one value'],
    ['an asset with two values on a date', withChanges({ version: 6, categories: [], transactions: [], accounts: [], plan: { assets: [{ name: 'Car', kind: 'OWN', values: [{ date: '2026-01-01', valueCents: 1 }, { date: '2026-01-01', valueCents: 2 }] }] } }), 'Plan: Asset "Car": has two values on the same date'],
    ['a paycheck plan with no salaries', withChanges({ version: 6, categories: [], transactions: [], accounts: [], plan: { paycheck: { scenarios: [], rates: {} } } }), 'Plan: A paycheck plan needs at least one salary'],
    ['a bucket in an account that is not in the file', withChanges({ version: 5, categories: [], transactions: [], accounts: [{ name: 'Fun money', type: 'FUND', startingBalanceCents: 0, startDate: '2026-01-01', inAccount: 'Savings' }] }), 'Account 1: no account named "Savings" in the backup'],
    ['a bucket in a credit card', withChanges({ version: 5, categories: [], transactions: [], accounts: [{ name: 'Visa', type: 'CREDIT_CARD', startingBalanceCents: 0, startDate: '2026-01-01' }, { name: 'Fun money', type: 'FUND', startingBalanceCents: 0, startDate: '2026-01-01', inAccount: 'Visa' }] }), 'Account 2: A bucket can only go in a bank account'],
    ['a bank account in another account', withChanges({ version: 5, categories: [], transactions: [], accounts: [{ name: 'Savings', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01' }, { name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01', inAccount: 'Savings' }] }), 'Account 2: Only a bucket can go in another account'],
    ['two income sources with the same name', withChanges({ income: { sources: [{ name: 'Job', amounts: [] }, { name: 'Job', amounts: [] }] } }), 'Two income sources are named "Job"'],
    ['the same month twice for a source', withChanges({ income: { sources: [{ name: 'Job', amounts: [{ month: '2026-01', amountCents: 1 }, { month: '2026-01', amountCents: 2 }] }] } }), 'Income source "Job" has 2026-01 twice'],
    ['a bill with a percent budget', withChanges({ categories: [{ name: 'Rent', kind: 'BILL', budgetType: 'PERCENT_OF_INCOME', budgetPercent: 10 }] }), 'Category 1: Bills use a fixed estimate'],
    ['a non-monthly bill without a due date', withChanges({ categories: [{ name: 'Insurance', kind: 'BILL', budgetCents: 600, frequencyMonths: 6 }] }), "Category 1: Enter when a bill that isn't monthly is next due"],
    ['two categories with the same name', withChanges({ categories: [{ name: 'Gas', kind: 'EXPENSE' }, { name: 'Gas', kind: 'BILL' }], transactions: [] }), 'Two categories are named "Gas"'],
    ['two remainders', withChanges({ categories: [{ name: 'A', kind: 'EXPENSE', budgetType: 'REMAINDER' }, { name: 'B', kind: 'EXPENSE', budgetType: 'REMAINDER' }], transactions: [] }), 'Only one category can be the remainder'],
    ['percents over 100%', withChanges({ categories: [{ name: 'A', kind: 'EXPENSE', budgetType: 'PERCENT_OF_INCOME', budgetPercent: 60 }, { name: 'B', kind: 'EXPENSE', budgetType: 'PERCENT_OF_INCOME', budgetPercent: 50 }], transactions: [] }), 'Percent budgets would total 110% of income. The most is 100%.'],
    ['a transaction for a category that is not in the file', withChanges({ transactions: [{ date: '2026-09-01', description: 'X', amountCents: 1, category: 'Gas' }] }), 'Transaction 1: no category named "Gas" in the backup'],
    ['two accounts with the same name', withChanges({ version: 4, categories: [], transactions: [], accounts: [{ name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01' }, { name: 'Checking', type: 'FUND', startingBalanceCents: 0, startDate: '2026-01-01' }] }), 'Account 2: two accounts are named "Checking"'],
    ['a transaction for an account that is not in the file', withChanges({ version: 4, categories: [], accounts: [], transactions: [{ date: '2026-09-01', description: 'X', amountCents: 1, category: null, account: 'Savings' }] }), 'Transaction 1: no account named "Savings" in the backup'],
    ['a transfer to the same account', withChanges({ version: 4, categories: [], accounts: [{ name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01' }], transactions: [{ date: '2026-09-01', description: 'X', amountCents: 1, category: null, account: 'Checking', transferTo: 'Checking' }] }), 'Transaction 1: A transfer has to go to a different account'],
    ['money in from an income source that is not in the file', withChanges({ version: 4, categories: [], accounts: [{ name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2026-01-01' }], transactions: [{ date: '2026-09-01', description: 'X', amountCents: -1, category: null, account: 'Checking', incomeSource: 'Lottery' }] }), 'Transaction 1: no income source named "Lottery" in the backup'],
    ['a version 4 backup without accounts', withChanges({ version: 4, categories: [], transactions: [] }), 'The backup has no accounts list'],
    ['a transaction with a bad date', withChanges({ transactions: [{ date: '2026-02-30', description: 'X', amountCents: 1, category: null }] }), 'Transaction 1: Date is not a real date'],
  ])('rejects %s', (_case, input, message) => {
    expect(() => parseBackup(input)).toThrow(message)
  })
})

describe('sample backups', () => {
  it.each([
    ['full-budget-3-months.json', 11, 72],
    ['full-budget-12-months.json', 13, 354],
    ['full-budget-5-years.json', 16, 2162],
  ])('sample-data/%s is a valid backup', (name, categories, transactions) => {
    // Tests run from the backend folder; sample-data/ sits beside it
    const file = JSON.parse(readFileSync(resolve(process.cwd(), '../sample-data', name), 'utf-8'))

    const backup = parseBackup(file)

    expect(backup.categories).toHaveLength(categories)
    expect(backup.transactions).toHaveLength(transactions)
  })
})

describe('/api/backup', () => {
  const auth = { Authorization: `Bearer ${VALID_TOKEN}` }

  it("downloads the signed-in user's backup", async () => {
    const backup = parseBackup(valid)
    const exportFn = vi.fn().mockResolvedValue(backup)
    const app = createApp({ corsOrigin: 'http://localhost:5173' }, fakeDependencies({ backup: { export: exportFn, restore: vi.fn() } }))

    const response = await request(app).get('/api/backup').set(auth)

    expect(response.status).toBe(200)
    expect(exportFn).toHaveBeenCalledWith(testUser.id)
    expect(response.body.categories).toHaveLength(4)
  })

  it('restores a valid backup', async () => {
    const restore = vi.fn(async (_userId: string, backup: Backup) => ({ categories: backup.categories.length, transactions: backup.transactions.length }))
    const app = createApp({ corsOrigin: 'http://localhost:5173' }, fakeDependencies({ backup: { export: vi.fn(), restore } }))

    const response = await request(app).post('/api/backup/restore').set(auth).send(valid)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ categories: 4, transactions: 3 })
    expect(restore).toHaveBeenCalledWith(testUser.id, expect.objectContaining({ income: expect.objectContaining({ other: [{ month: '2026-09', amountCents: 150000 }] }) }))
  })

  it('changes nothing when the backup has a problem', async () => {
    const restore = vi.fn()
    const app = createApp({ corsOrigin: 'http://localhost:5173' }, fakeDependencies({ backup: { export: vi.fn(), restore } }))

    const response = await request(app).post('/api/backup/restore').set(auth).send(withChanges({ version: 9 }))

    expect(response.status).toBe(400)
    expect(restore).not.toHaveBeenCalled()
  })
})
