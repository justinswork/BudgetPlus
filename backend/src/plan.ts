import type { AccountType } from './accounts.ts'
import type { Database } from './db.ts'
import { ValidationError } from './errors.ts'
import { nullable, requireBudgetCents, requireCents, requireDate, requireObject, requireOneOf, requireText } from './validation.ts'

// The Plan tab: a paycheck calculator, net worth over time, a forecast, and goals.

// ------------------------------------------------------------------ paycheck calculator

// How often a salary is paid: monthly, twice a month, every two weeks, or weekly
export const PAYCHECKS_PER_YEAR = [12, 24, 26, 52] as const
export type PaychecksPerYear = (typeof PAYCHECKS_PER_YEAR)[number]

// One column of the calculator: the current salary, or a "what if"
export type PaycheckScenario = {
  name: string
  salaryCents: number // per year, before anything comes out
  paychecksPerYear: PaychecksPerYear
  traditional401kPercent: number // of each check, taken out before income tax
  roth401kPercent: number
  insuranceCents: number // health insurance and the like, each check, taken out before all taxes
}

export const FILING_STATUSES = ['SINGLE', 'JOINT', 'HEAD'] as const
export type FilingStatus = (typeof FILING_STATUSES)[number]

// Flat shares of each check, as percents (7.65 = 7.65%). Federal tax isn't a flat share: the app
// works it out from the tax brackets for the filing status.
export type PaycheckRates = {
  socialSecurityPercent: number
  medicarePercent: number
  filingStatus: FilingStatus
  statePercent: number
}

export type PaycheckPlan = {
  scenarios: PaycheckScenario[] // the first is the current salary
  rates: PaycheckRates
  housingCents: number | null // a monthly rent or mortgage, to show as a share of take-home pay
}

export const MAX_SCENARIOS = 6
const MAX_SALARY_CENTS = 100_000_000_00 // $100 million

// A percent from 0 to 100 with at most four decimal places (1.5314)
function requireRate(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new ValidationError(`${field} must be a percent from 0 to 100`)
  }
  if (Math.abs(value * 10000 - Math.round(value * 10000)) > 1e-6) {
    throw new ValidationError(`${field} can have at most four decimal places`)
  }
  return value
}

function requireWholeCents(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_SALARY_CENTS) {
    throw new ValidationError(`${field} must be a whole number of cents, zero or more`)
  }
  return value
}

// Checks a paycheck plan sent by the app or found in a backup. Throws ValidationError.
export function parsePaycheckPlan(raw: unknown): PaycheckPlan {
  const body = requireObject(raw)
  if (!Array.isArray(body.scenarios) || body.scenarios.length === 0) {
    throw new ValidationError('A paycheck plan needs at least one salary')
  }
  if (body.scenarios.length > MAX_SCENARIOS) throw new ValidationError(`A paycheck plan can compare at most ${MAX_SCENARIOS} salaries`)
  const scenarios = body.scenarios.map((item: unknown, index: number): PaycheckScenario => {
    try {
      const s = requireObject(item)
      const traditional = requireRate(s.traditional401kPercent, 'Traditional 401(k)')
      const roth = requireRate(s.roth401kPercent, 'Roth 401(k)')
      if (traditional + roth > 100) throw new ValidationError("401(k) contributions can't add up to more than 100%")
      return {
        name: requireText(s.name, 'Name', 40),
        salaryCents: requireWholeCents(s.salaryCents, 'Salary'),
        paychecksPerYear: Number(requireOneOf(String(s.paychecksPerYear), 'Paychecks per year', PAYCHECKS_PER_YEAR.map(String))) as PaychecksPerYear,
        traditional401kPercent: traditional,
        roth401kPercent: roth,
        // Plans saved before insurance was added have none
        insuranceCents: s.insuranceCents === undefined ? 0 : requireWholeCents(s.insuranceCents, 'Insurance'),
      }
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(`Salary ${index + 1}: ${error.message}`)
      throw error
    }
  })
  const r = requireObject(body.rates)
  const rates = {
    socialSecurityPercent: requireRate(r.socialSecurityPercent, 'Social Security'),
    medicarePercent: requireRate(r.medicarePercent, 'Medicare'),
    // Plans saved before federal tax was automatic have no filing status
    filingStatus: r.filingStatus === undefined ? 'SINGLE' : (requireOneOf(String(r.filingStatus), 'Filing status', [...FILING_STATUSES]) as FilingStatus),
    statePercent: requireRate(r.statePercent, 'State'),
  }
  const housingCents = body.housingCents === null || body.housingCents === undefined ? null : requireWholeCents(body.housingCents, 'Housing payment')
  return { scenarios, rates, housingCents }
}

// ------------------------------------------------------------------ net worth

export type NetWorthMonth = {
  month: string // YYYY-MM
  assetsCents: number // what accounts hold (and any card credit), plus things owned like a home
  debtsCents: number // what's owed on cards and loans, as a positive amount
  netWorthCents: number // assets less debts
}

// Things owned or owed outside of accounts (a home, a car, a mortgage), with values typed in now
// and then. Each value holds until the next one.
export const ASSET_KINDS = ['OWN', 'OWE'] as const
export type AssetKind = (typeof ASSET_KINDS)[number]
export type AssetValue = { date: string; valueCents: number }
// values oldest first; a closed one (sold, paid off) is listed apart but its values still count
export type Asset = { id: string; name: string; kind: AssetKind; closed: boolean; values: AssetValue[] }
export const ASSET_NOT_FOUND = 'Asset not found'
export const LAST_ASSET_VALUE = "An asset needs at least one value. Remove the asset instead."

type WorthAccount = { id: string; type: AccountType; startingBalanceCents: number; startDate: string }
type WorthTransaction = { date: string; amountCents: number; accountId: string; transferAccountId: string | null }
type WorthAsset = { kind: AssetKind; values: AssetValue[] }

// "2026-10" → "2026-11"
function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

// What every account held at the end of each month, from the earliest start or transaction through
// `through`. From its start date on, an account's balance follows the same rule as balanceOf.
// Before it, the balance is worked backward from the starting balance through the transactions
// recorded before then (like an account started this year with years of imported history).
// An account counts from its start date or first transaction, whichever is earlier. Balances below
// zero (a card's) are debts; above zero, assets. Assets and loans count from their first value.
export function netWorthByMonth(accounts: WorthAccount[], transactions: WorthTransaction[], through: string, assets: WorthAsset[] = []): NetWorthMonth[] {
  const valued = assets.filter((a) => a.values.length > 0).map((a) => ({ kind: a.kind, values: [...a.values].sort((x, y) => x.date.localeCompare(y.date)) }))
  if (accounts.length === 0 && valued.length === 0) return []
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date))
  const byId = new Map(accounts.map((a) => [a.id, a]))
  // When each account first counts, and what it held before any transaction: its starting balance
  // less everything that happened before its start date
  const opened = new Map(accounts.map((a) => [a.id, a.startDate]))
  const balances = new Map(accounts.map((a) => [a.id, a.startingBalanceCents]))
  const effects = (t: WorthTransaction): [string | null, number][] => [
    [t.accountId, -t.amountCents],
    [t.transferAccountId, t.amountCents],
  ]
  for (const t of sorted) {
    for (const [id, cents] of effects(t)) {
      const account = id ? byId.get(id) : undefined
      if (!account) continue
      if (t.date < opened.get(account.id)!) opened.set(account.id, t.date)
      if (t.date < account.startDate) balances.set(account.id, balances.get(account.id)! - cents)
    }
  }
  const first = [...opened.values(), ...valued.map((a) => a.values[0].date)].sort()[0].slice(0, 7)
  const apply = (id: string | null, cents: number) => {
    if (id && balances.has(id)) balances.set(id, balances.get(id)! + cents)
  }
  const months: NetWorthMonth[] = []
  let next = 0
  for (let month = first; month <= through; month = nextMonth(month)) {
    const end = lastDay(month)
    for (; next < sorted.length && sorted[next].date <= end; next++) {
      const t = sorted[next]
      for (const [id, cents] of effects(t)) apply(id, cents)
    }
    let assets = 0
    let debts = 0
    for (const account of accounts) {
      if (opened.get(account.id)! > end) continue
      const balance = balances.get(account.id)!
      if (balance >= 0) assets += balance
      else debts -= balance
    }
    for (const asset of valued) {
      const value = asset.values.findLast((v) => v.date <= end)
      if (!value) continue
      if (asset.kind === 'OWN') assets += value.valueCents
      else debts += value.valueCents
    }
    months.push({ month, assetsCents: assets, debtsCents: debts, netWorthCents: assets - debts })
  }
  return months
}

// ------------------------------------------------------------------ net worth goal

export type NetWorthGoal = { amountCents: number; date: string | null }

// A net worth goal sent by the app or found in a backup: an amount above zero, and optionally a date
export function parseNetWorthGoal(raw: unknown): NetWorthGoal {
  const body = requireObject(raw)
  const amountCents = requireCents(body.amountCents, 'Goal')
  if (amountCents < 0) throw new ValidationError('Goal must be more than zero')
  return { amountCents, date: nullable(body.date ?? null, (v) => requireDate(v, 'Goal date')) }
}

// ------------------------------------------------------------------ store

export type PlanStore = {
  getPaycheck(userId: string): Promise<PaycheckPlan | null>
  savePaycheck(userId: string, plan: PaycheckPlan): Promise<PaycheckPlan>
  getNetWorthGoal(userId: string): Promise<NetWorthGoal | null>
  // null clears the goal
  saveNetWorthGoal(userId: string, goal: NetWorthGoal | null): Promise<NetWorthGoal | null>
  // Everything the net worth chart needs
  loadWorth(userId: string): Promise<{ accounts: WorthAccount[]; transactions: WorthTransaction[]; assets: WorthAsset[] }>
  listAssets(userId: string): Promise<Asset[]>
  createAsset(userId: string, asset: { name: string; kind: AssetKind; value: AssetValue }): Promise<Asset>
  // null when there's no such asset
  updateAsset(userId: string, id: string, changes: AssetChanges): Promise<Asset | null>
  deleteAsset(userId: string, id: string): Promise<boolean>
  // Adds a value, or replaces the one on that date
  setAssetValue(userId: string, id: string, value: AssetValue): Promise<Asset | null>
  // Throws ValidationError (LAST_ASSET_VALUE) for an asset's only value
  deleteAssetValue(userId: string, id: string, date: string): Promise<Asset | null>
}

export type AssetChanges = { name?: string; kind?: AssetKind; closed?: boolean }

// Checks a new asset or a change to one. Throws ValidationError.
export function parseAssetValue(body: Record<string, unknown>): AssetValue {
  return { date: requireDate(body.date, 'Date'), valueCents: requireBudgetCents(body.valueCents, 'Value') }
}
export const parseAssetName = (value: unknown) => requireText(value, 'Name', 100)
export const parseAssetKind = (value: unknown) => requireOneOf(value, 'Kind', ASSET_KINDS)

const assetSelect = { id: true, name: true, kind: true, closed: true, values: { select: { date: true, valueCents: true }, orderBy: { date: 'asc' as const } } }
type AssetRow = { id: string; name: string; kind: AssetKind; closed: boolean; values: { date: Date; valueCents: number }[] }
const assetOf = (row: AssetRow): Asset => ({ ...row, values: row.values.map((v) => ({ date: day(v.date), valueCents: v.valueCents })) })
const toDate = (date: string) => new Date(`${date}T00:00:00Z`)

const day = (date: Date) => date.toISOString().slice(0, 10)

export function createPlanStore(db: Database): PlanStore {
  return {
    getPaycheck: async (userId) => {
      const row = await db.planSettings.findUnique({ where: { userId }, select: { paycheck: true } })
      return row?.paycheck ? parsePaycheckPlan(row.paycheck) : null
    },

    savePaycheck: async (userId, plan) => {
      await db.planSettings.upsert({ where: { userId }, create: { userId, paycheck: plan }, update: { paycheck: plan } })
      return plan
    },

    getNetWorthGoal: async (userId) => {
      const row = await db.planSettings.findUnique({ where: { userId }, select: { netWorthGoalCents: true, netWorthGoalDate: true } })
      return row?.netWorthGoalCents ? { amountCents: row.netWorthGoalCents, date: row.netWorthGoalDate ? day(row.netWorthGoalDate) : null } : null
    },

    saveNetWorthGoal: async (userId, goal) => {
      const data = { netWorthGoalCents: goal?.amountCents ?? null, netWorthGoalDate: goal?.date ? new Date(`${goal.date}T00:00:00Z`) : null }
      await db.planSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data })
      return goal
    },

    loadWorth: async (userId) => {
      const [accounts, transactions] = await Promise.all([
        db.account.findMany({ where: { userId }, select: { id: true, type: true, startingBalanceCents: true, startDate: true } }),
        db.transaction.findMany({ where: { userId }, select: { date: true, amountCents: true, accountId: true, transferAccountId: true } }),
      ])
      const assets = await db.asset.findMany({ where: { userId }, select: assetSelect })
      return {
        accounts: accounts.map((a) => ({ ...a, startDate: day(a.startDate) })),
        transactions: transactions.map((t) => ({ ...t, date: day(t.date) })),
        assets: assets.map(assetOf),
      }
    },

    listAssets: async (userId) => {
      const rows = await db.asset.findMany({ where: { userId }, select: assetSelect, orderBy: [{ closed: 'asc' }, { kind: 'asc' }, { createdAt: 'asc' }] })
      return rows.map(assetOf)
    },

    createAsset: async (userId, { name, kind, value }) => {
      const row = await db.asset.create({
        data: { userId, name, kind, values: { create: { date: toDate(value.date), valueCents: value.valueCents } } },
        select: assetSelect,
      })
      return assetOf(row)
    },

    updateAsset: async (userId, id, changes) => {
      const { count } = await db.asset.updateMany({ where: { id, userId }, data: changes })
      if (count === 0) return null
      return assetOf(await db.asset.findUniqueOrThrow({ where: { id }, select: assetSelect }))
    },

    deleteAsset: async (userId, id) => {
      const { count } = await db.asset.deleteMany({ where: { id, userId } })
      return count > 0
    },

    setAssetValue: async (userId, id, value) => {
      const owned = await db.asset.findFirst({ where: { id, userId }, select: { id: true } })
      if (!owned) return null
      const date = toDate(value.date)
      await db.assetValue.upsert({
        where: { assetId_date: { assetId: id, date } },
        create: { assetId: id, date, valueCents: value.valueCents },
        update: { valueCents: value.valueCents },
      })
      return assetOf(await db.asset.findUniqueOrThrow({ where: { id }, select: assetSelect }))
    },

    deleteAssetValue: async (userId, id, date) => {
      const asset = await db.asset.findFirst({ where: { id, userId }, select: assetSelect })
      if (!asset) return null
      if (!asset.values.some((v) => day(v.date) === date)) return assetOf(asset)
      if (asset.values.length === 1) throw new ValidationError(LAST_ASSET_VALUE)
      await db.assetValue.delete({ where: { assetId_date: { assetId: id, date: toDate(date) } } })
      return assetOf(await db.asset.findUniqueOrThrow({ where: { id }, select: assetSelect }))
    },
  }
}
