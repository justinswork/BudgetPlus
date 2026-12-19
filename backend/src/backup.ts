import { ACCOUNT_TYPES, checkBuckets, DEFAULT_ACCOUNT_NAME, ONLY_BUCKETS_HAVE_GOALS, type AccountInput } from './accounts.ts'
import {
  BUDGET_TYPES,
  budgetRowData,
  CATEGORY_KINDS,
  categoriesInMonth,
  categoryAfterChange,
  percentTotalError,
  SECOND_REMAINDER,
  toRecord,
  type BudgetVersion,
  type Category,
} from './categories.ts'
import type { Database } from './db.ts'
import { ConflictError, ValidationError } from './errors.ts'
import { parseAssetKind, parseAssetName, parseAssetValue, parseNetWorthGoal, parsePaycheckPlan, type AssetKind, type AssetValue, type NetWorthGoal, type PaycheckPlan } from './plan.ts'
import { INCOME_ONLY, TRANSFER_HAS_CATEGORY, TRANSFER_SAME_ACCOUNT } from './transactions.ts'
import {
  nullable,
  requireBalanceCents,
  requireBudgetCents,
  requireCents,
  requireDate,
  requireFrequencyMonths,
  requireMonth,
  requireObject,
  requireOneOf,
  requirePercent,
  requireText,
} from './validation.ts'

// A user's whole budget in one file: income by month, accounts, categories with their budgets, and
// transactions. Transactions name their category and account rather than using database ids, so a
// backup can be restored into any user. Restoring replaces everything the user had.

export const BACKUP_FORMAT = 'budget-plus-backup'
// Version 7 added the months marked complete; version 6, bucket goals and the Plan tab (paycheck calculator, net worth goal, assets);
// version 5, the bank account each bucket is in; version 4, accounts; version 3, each
// category's budget history; version 2, income by month. Older files can still be restored: their
// transactions go in a "Checking" account, and their one budget per category starts in the month
// the category was added.
export const BACKUP_VERSION = 7
const MAX_ACCOUNTS = 200
const MAX_ASSETS = 100
const MAX_ASSET_VALUES = 2000
const MAX_INCOME_ROWS = 2000
const MAX_CATEGORIES = 500
const MAX_COMPLETED_MONTHS = 2000
const MAX_TRANSACTIONS = 20000

export type BackupCategory = Pick<Category, 'name' | 'kind' | 'frequencyMonths' | 'nextDueDate'> & {
  // When the category was added
  createdOn: string
  // Every budget it has had, oldest first, each from its month on; the first is when it starts
  budgets: BudgetVersion[]
}

export type BackupTransaction = {
  date: string
  description: string
  amountCents: number
  category: string | null // the category's name
  account: string // the account's name
  transferTo: string | null // for a transfer, the name of the account the money moved to
  incomeSource: string | null // for money in, the name of the income source it's from
  otherIncome: boolean // money in marked as other income
}

export type BackupAccount = Omit<AccountInput, 'parentAccountId' | 'targetCents' | 'targetDate'> & {
  inAccount: string | null // for a bucket, the name of the bank account it's in
  targetCents: number | null // for a bucket, its goal
  targetDate: string | null
}

// The Plan tab's saved settings, and things owned or owed outside of accounts
export type BackupAsset = { name: string; kind: AssetKind; closed: boolean; values: AssetValue[] }
export type BackupPlan = { paycheck: PaycheckPlan | null; netWorthGoal: NetWorthGoal | null; assets: BackupAsset[] }

// Income sources with every amount they've had (each from its month on), plus one-off other income
export type BackupIncome = {
  sources: { name: string; amounts: { month: string; amountCents: number }[] }[]
  other: { month: string; amountCents: number }[]
}

export type Backup = {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  exportedAt: string
  income: BackupIncome
  accounts: BackupAccount[]
  categories: BackupCategory[]
  transactions: BackupTransaction[]
  plan: BackupPlan
  // Months marked complete, oldest first (YYYY-MM)
  completedMonths: string[]
}

// Checks a backup file from the user against every rule the app enforces, so restoring it can't
// produce data the app wouldn't allow. Throws ValidationError naming the first problem found.
export function parseBackup(raw: unknown): Backup {
  const body = requireObject(raw)
  if (body.format !== BACKUP_FORMAT) throw new ValidationError("This isn't a Budget+ backup file")
  if (![1, 2, 3, 4, 5, 6, BACKUP_VERSION].includes(body.version as number)) {
    throw new ValidationError(`This backup is version ${String(body.version)}; only versions 1 to ${BACKUP_VERSION} can be restored`)
  }

  if (!Array.isArray(body.categories)) throw new ValidationError('The backup has no categories list')
  if (body.categories.length > MAX_CATEGORIES) throw new ValidationError(`A backup can have at most ${MAX_CATEGORIES} categories`)
  const categories = body.categories.map((raw: unknown, index: number): BackupCategory => {
    const where = (message: string) => new ValidationError(`Category ${index + 1}: ${message}`)
    try {
      const c = requireObject(raw)
      const name = requireText(c.name, 'Name', 100)
      const kind = requireOneOf(c.kind, 'Kind', CATEGORY_KINDS)
      const schedule = {
        frequencyMonths: c.frequencyMonths === undefined ? undefined : requireFrequencyMonths(c.frequencyMonths, 'Frequency'),
        nextDueDate: c.nextDueDate === undefined ? undefined : nullable(c.nextDueDate, (v) => requireDate(v, 'Next due date')),
      }
      const createdOn = c.createdOn === undefined ? null : requireDate(c.createdOn, 'Created on')
      // Same rules as setting a budget through the app
      const settle = (b: Record<string, unknown>) =>
        categoryAfterChange(null, {
          name,
          kind,
          ...schedule,
          budgetType: b.budgetType === undefined ? undefined : requireOneOf(b.budgetType, 'Budget type', BUDGET_TYPES),
          budgetCents: b.budgetCents === undefined ? undefined : nullable(b.budgetCents, (v) => requireBudgetCents(v, 'Budget amount')),
          budgetPercent: b.budgetPercent === undefined ? undefined : nullable(b.budgetPercent, (v) => requirePercent(v, 'Budget percent')),
        })

      let budgets: BudgetVersion[]
      let settled: Omit<Category, 'id'>
      if ((body.version as number) >= 3) {
        if (!Array.isArray(c.budgets) || c.budgets.length === 0) throw new ValidationError('No budgets list')
        settled = settle({})
        budgets = c.budgets.map((item: unknown): BudgetVersion => {
          const b = requireObject(item)
          const month = requireMonth(b.month, 'Budget month')
          if (b.stopped === true) return { month, stopped: true, budgetType: 'FIXED', budgetCents: null, budgetPercent: null }
          const { budgetType, budgetCents, budgetPercent } = settle(b)
          return { month, stopped: false, budgetType, budgetCents, budgetPercent }
        })
        for (let i = 1; i < budgets.length; i++) {
          if (budgets[i].month <= budgets[i - 1].month) throw new ValidationError('Budgets must be in month order, each month once')
        }
        if (budgets[0].stopped) throw new ValidationError("A category can't start out removed")
      } else {
        // Older backups have one budget, from the month the category was added
        settled = settle(c)
        const { budgetType, budgetCents, budgetPercent } = settled
        const month = (createdOn ?? new Date().toISOString().slice(0, 10)).slice(0, 7)
        budgets = [{ month, stopped: false, budgetType, budgetCents, budgetPercent }]
      }
      return {
        name,
        kind,
        frequencyMonths: settled.frequencyMonths,
        nextDueDate: settled.nextDueDate,
        createdOn: createdOn ?? `${budgets[0].month}-01`,
        budgets,
      }
    } catch (error) {
      if (error instanceof ValidationError) throw where(error.message)
      throw error
    }
  })

  // Rules across categories
  const names = new Set<string>()
  for (const category of categories) {
    if (names.has(category.name)) throw new ValidationError(`Two categories are named "${category.name}"`)
    names.add(category.name)
  }
  // In every month a budget changes: one remainder, and percent budgets of at most 100%
  const records = categories.map((c, i) => ({ ...c, id: String(i) }))
  const changeMonths = [...new Set(categories.flatMap((c) => c.budgets.map((b) => b.month)))].sort()
  for (const month of changeMonths) {
    const plan = categoriesInMonth(records, month)
    if (plan.filter((c) => c.budgetType === 'REMAINDER').length > 1) throw new ValidationError(`${month}: ${SECOND_REMAINDER}`)
    const percentError = percentTotalError(plan.reduce((sum, c) => sum + Math.round((c.budgetPercent ?? 0) * 100), 0))
    if (percentError) throw new ValidationError(`${month}: ${percentError}`)
  }

  const hasAccounts = (body.version as number) >= 4
  const accounts = hasAccounts ? parseAccounts(body.accounts, body.version as number) : []
  const accountNames = new Set(accounts.map((a) => a.name))

  if (!Array.isArray(body.transactions)) throw new ValidationError('The backup has no transactions list')
  if (body.transactions.length > MAX_TRANSACTIONS) throw new ValidationError(`A backup can have at most ${MAX_TRANSACTIONS} transactions`)
  const income =
    body.version === 1
      ? null
      : parseIncome(body.income)
  const sourceNames = new Set(income?.sources.map((s) => s.name) ?? [])
  const transactions = body.transactions.map((raw: unknown, index: number): BackupTransaction => {
    try {
      const t = requireObject(raw)
      const category = nullable(t.category ?? null, (v) => requireText(v, 'Category', 100))
      if (category !== null && !names.has(category)) throw new ValidationError(`no category named "${category}" in the backup`)
      // Older backups have no accounts; their transactions all go in one bank account
      const account = hasAccounts ? requireText(t.account, 'Account', 100) : DEFAULT_ACCOUNT_NAME
      if (hasAccounts && !accountNames.has(account)) throw new ValidationError(`no account named "${account}" in the backup`)
      const transferTo = hasAccounts ? nullable(t.transferTo ?? null, (v) => requireText(v, 'Transfer to', 100)) : null
      if (transferTo !== null) {
        if (!accountNames.has(transferTo)) throw new ValidationError(`no account named "${transferTo}" in the backup`)
        if (transferTo === account) throw new ValidationError(TRANSFER_SAME_ACCOUNT)
        if (category !== null) throw new ValidationError(TRANSFER_HAS_CATEGORY)
      }
      const incomeSource = hasAccounts ? nullable(t.incomeSource ?? null, (v) => requireText(v, 'Income source', 100)) : null
      const otherIncome = hasAccounts && t.otherIncome === true
      if (incomeSource !== null && !sourceNames.has(incomeSource)) {
        throw new ValidationError(`no income source named "${incomeSource}" in the backup`)
      }
      const kinds = [category !== null, transferTo !== null, incomeSource !== null, otherIncome].filter(Boolean).length
      if (kinds > 1) throw new ValidationError(INCOME_ONLY)
      return {
        date: requireDate(t.date, 'Date'),
        description: requireText(t.description, 'Description', 200),
        amountCents: requireCents(t.amountCents, 'Amount'),
        category,
        account,
        transferTo,
        incomeSource,
        otherIncome,
      }
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(`Transaction ${index + 1}: ${error.message}`)
      throw error
    }
  })

  const allIncome = income ?? incomeFromVersion1(body.monthlyIncomeCents, categories, transactions)

  if (!hasAccounts && transactions.length > 0) {
    // Starting at $0 on the first transaction's day
    const startDate = transactions.map((t) => t.date).sort()[0]
    accounts.push({ name: DEFAULT_ACCOUNT_NAME, type: 'BANK', startingBalanceCents: 0, startDate, closed: false, inAccount: null, targetCents: null, targetDate: null })
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: String(body.exportedAt ?? ''),
    income: allIncome,
    plan: (body.version as number) >= 6 ? parsePlan(body.plan) : { paycheck: null, netWorthGoal: null, assets: [] },
    completedMonths: (body.version as number) >= 7 ? parseCompletedMonths(body.completedMonths) : [],
    accounts,
    categories,
    transactions,
  }
}

// The months marked complete in a version 7 backup: real months, each once, oldest first
function parseCompletedMonths(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new ValidationError('The backup has no list of complete months')
  if (raw.length > MAX_COMPLETED_MONTHS) throw new ValidationError(`A backup can have at most ${MAX_COMPLETED_MONTHS} complete months`)
  const months = raw.map((m, i) => requireMonth(m, `Complete month ${i + 1}`))
  if (new Set(months).size !== months.length) throw new ValidationError('A month is marked complete twice')
  return months.sort()
}

// A bucket's goal in a version 6 backup: only buckets can have one, and it's more than zero
function goalOf(a: Record<string, unknown>, hasGoals: boolean): { targetCents: number | null; targetDate: string | null } {
  if (!hasGoals) return { targetCents: null, targetDate: null }
  const targetCents = nullable(a.targetCents ?? null, (v) => requireCents(v, 'Goal'))
  const targetDate = nullable(a.targetDate ?? null, (v) => requireDate(v, 'Goal date'))
  if (targetCents !== null && targetCents < 0) throw new ValidationError('Goal must be more than zero')
  if ((targetCents !== null || targetDate !== null) && a.type !== 'FUND') throw new ValidationError(ONLY_BUCKETS_HAVE_GOALS)
  return { targetCents, targetDate }
}

// Assets in a version 6 backup: each with at least one value, and one value per date
function parseAssets(raw: unknown): BackupAsset[] {
  if (!Array.isArray(raw)) throw new ValidationError('Assets must be a list')
  if (raw.length > MAX_ASSETS) throw new ValidationError(`A backup can have at most ${MAX_ASSETS} assets`)
  return raw.map((item: unknown, index: number) => {
    const a = requireObject(item)
    const name = typeof a.name === 'string' ? a.name : `asset ${index + 1}`
    try {
      if (!Array.isArray(a.values) || a.values.length === 0) throw new ValidationError('needs at least one value')
      if (a.values.length > MAX_ASSET_VALUES) throw new ValidationError(`can have at most ${MAX_ASSET_VALUES} values`)
      const values = a.values.map((v: unknown) => parseAssetValue(requireObject(v))).sort((x, y) => x.date.localeCompare(y.date))
      if (new Set(values.map((v) => v.date)).size !== values.length) throw new ValidationError('has two values on the same date')
      return { name: parseAssetName(a.name), kind: parseAssetKind(a.kind), closed: a.closed === true, values }
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(`Asset "${name}": ${error.message}`)
      throw error
    }
  })
}

// The Plan tab's settings in a version 6 backup; either can be null (never saved)
function parsePlan(raw: unknown): BackupPlan {
  const plan = requireObject(raw ?? {})
  try {
    return {
      paycheck: nullable(plan.paycheck ?? null, parsePaycheckPlan),
      netWorthGoal: nullable(plan.netWorthGoal ?? null, parseNetWorthGoal),
      assets: parseAssets(plan.assets ?? []),
    }
  } catch (error) {
    if (error instanceof ValidationError) throw new ValidationError(`Plan: ${error.message}`)
    throw error
  }
}

// Version 5 and later say which bank account each bucket is in; version 6 and later, bucket goals
function parseAccounts(raw: unknown, version: number): BackupAccount[] {
  const hasBuckets = version >= 5
  const hasGoals = version >= 6
  if (!Array.isArray(raw)) throw new ValidationError('The backup has no accounts list')
  if (raw.length > MAX_ACCOUNTS) throw new ValidationError(`A backup can have at most ${MAX_ACCOUNTS} accounts`)
  const names = new Set<string>()
  const accounts = raw.map((item: unknown, index: number): BackupAccount => {
    try {
      const a = requireObject(item)
      const name = requireText(a.name, 'Name', 100)
      if (names.has(name)) throw new ValidationError(`two accounts are named "${name}"`)
      names.add(name)
      return {
        name,
        type: requireOneOf(a.type, 'Type', ACCOUNT_TYPES),
        startingBalanceCents: requireBalanceCents(a.startingBalanceCents, 'Starting balance'),
        startDate: requireDate(a.startDate, 'Start date'),
        closed: a.closed === true,
        inAccount: hasBuckets ? nullable(a.inAccount ?? null, (v) => requireText(v, 'In account', 100)) : null,
        ...goalOf(a, hasGoals),
      }
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(`Account ${index + 1}: ${error.message}`)
      throw error
    }
  })
  // Each bucket's bank account, by the same rules as the app. (A bucket's account has to be a bank
  // account, so no other account can end up holding buckets.)
  const accountNames = new Set(accounts.map((a) => a.name))
  accounts.forEach((a, index) => {
    if (a.inAccount === null) return
    try {
      if (!accountNames.has(a.inAccount)) throw new ValidationError(`no account named "${a.inAccount}" in the backup`)
      checkBuckets(
        { id: a.name, type: a.type, parentAccountId: a.inAccount },
        accounts.filter((o) => o !== a).map((o) => ({ id: o.name, type: o.type, parentAccountId: o.inAccount })),
      )
    } catch (error) {
      if (error instanceof ValidationError || error instanceof ConflictError) {
        throw new ValidationError(`Account ${index + 1}: ${error.message}`)
      }
      throw error
    }
  })
  return accounts
}

// A list of { month, amountCents } with each month at most once
function parseMonthAmounts(raw: unknown, what: string): { month: string; amountCents: number }[] {
  if (!Array.isArray(raw)) throw new ValidationError(`${what} has no list of amounts`)
  if (raw.length > MAX_INCOME_ROWS) throw new ValidationError(`${what} has too many amounts`)
  const seen = new Set<string>()
  const amounts = raw.map((item: unknown) => {
    const a = requireObject(item)
    const month = requireMonth(a.month, `${what} month`)
    if (seen.has(month)) throw new ValidationError(`${what} has ${month} twice`)
    seen.add(month)
    return { month, amountCents: requireBudgetCents(a.amountCents, `${what} amount`) }
  })
  return amounts.sort((a, b) => a.month.localeCompare(b.month))
}

function parseIncome(raw: unknown): BackupIncome {
  const income = requireObject(raw ?? {})
  const rawSources = income.sources ?? []
  if (!Array.isArray(rawSources)) throw new ValidationError('The backup has no income sources list')
  const names = new Set<string>()
  const sources = rawSources.map((item: unknown, index: number) => {
    const source = requireObject(item)
    const name = requireText(source.name, `Income source ${index + 1} name`, 100)
    if (names.has(name)) throw new ValidationError(`Two income sources are named "${name}"`)
    names.add(name)
    return { name, amounts: parseMonthAmounts(source.amounts, `Income source "${name}"`) }
  })
  const other = parseMonthAmounts(income.other ?? [], 'Other income').filter((o) => o.amountCents > 0)
  return { sources, other }
}

// A version 1 backup has one monthly income; it becomes a source called "Income" that starts in
// the earliest month the backup has data for, so every month in it has that income.
function incomeFromVersion1(raw: unknown, categories: BackupCategory[], transactions: BackupTransaction[]): BackupIncome {
  const amountCents = nullable(raw ?? null, (v) => requireBudgetCents(v, 'Monthly income'))
  if (amountCents === null) return { sources: [], other: [] }
  const dates = [...categories.map((c) => c.createdOn), ...transactions.map((t) => t.date), new Date().toISOString().slice(0, 10)]
  const month = dates.sort()[0].slice(0, 7)
  return { sources: [{ name: 'Income', amounts: [{ month, amountCents }] }], other: [] }
}

export type RestoreResult = { categories: number; transactions: number }

// Reads and replaces a user's whole account
export type BackupStore = {
  export(userId: string): Promise<Backup>
  // Deletes the user's categories and transactions and loads the backup's, all or nothing.
  // The backup must have been checked with parseBackup.
  restore(userId: string, backup: Backup): Promise<RestoreResult>
}

const day = (date: Date) => date.toISOString().slice(0, 10)
const toDay = (date: string) => new Date(`${date}T00:00:00Z`)

export function createBackupStore(db: Database): BackupStore {
  return {
    export: async (userId) => {
      const sources = await db.incomeSource.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: { name: true, amounts: { orderBy: { month: 'asc' }, select: { month: true, amountCents: true } } },
      })
      const other = await db.otherIncome.findMany({ where: { userId }, orderBy: { month: 'asc' }, select: { month: true, amountCents: true } })
      const accounts = await db.account.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          name: true,
          type: true,
          startingBalanceCents: true,
          startDate: true,
          closed: true,
          parentAccount: { select: { name: true } },
          targetCents: true,
          targetDate: true,
        },
      })
      const settings = await db.planSettings.findUnique({ where: { userId } })
      const completed = await db.completedMonth.findMany({ where: { userId }, orderBy: { month: 'asc' }, select: { month: true } })
      const assets = await db.asset.findMany({
        where: { userId },
        orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
        select: { name: true, kind: true, closed: true, values: { orderBy: { date: 'asc' }, select: { date: true, valueCents: true } } },
      })
      const categories = await db.category.findMany({
        where: { userId },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          kind: true,
          frequencyMonths: true,
          nextDueDate: true,
          createdAt: true,
          budgets: {
            orderBy: { month: 'asc' },
            select: { month: true, stopped: true, budgetType: true, budgetCents: true, budgetPercentHundredths: true },
          },
        },
      })
      const transactions = await db.transaction.findMany({
        where: { userId },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        select: { date: true, description: true, amountCents: true, category: { select: { name: true } }, account: { select: { name: true } }, transferAccount: { select: { name: true } }, incomeSource: { select: { name: true } }, isOtherIncome: true },
      })
      return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        income: { sources, other },
        accounts: accounts.map(({ parentAccount, ...a }) => ({
          ...a,
          startDate: day(a.startDate),
          targetDate: a.targetDate ? day(a.targetDate) : null,
          inAccount: parentAccount?.name ?? null,
        })),
        plan: {
          paycheck: settings?.paycheck ? parsePaycheckPlan(settings.paycheck) : null,
          netWorthGoal: settings?.netWorthGoalCents
            ? { amountCents: settings.netWorthGoalCents, date: settings.netWorthGoalDate ? day(settings.netWorthGoalDate) : null }
            : null,
          assets: assets.map((a) => ({ ...a, values: a.values.map((v) => ({ date: day(v.date), valueCents: v.valueCents })) })),
        },
        categories: categories.map((c) => {
          const record = toRecord(c)
          return {
            name: record.name,
            kind: record.kind,
            frequencyMonths: record.frequencyMonths,
            nextDueDate: record.nextDueDate,
            createdOn: day(c.createdAt),
            budgets: record.budgets,
          }
        }),
        transactions: transactions.map((t) => ({
          date: day(t.date),
          description: t.description,
          amountCents: t.amountCents,
          category: t.category?.name ?? null,
          account: t.account.name,
          transferTo: t.transferAccount?.name ?? null,
          incomeSource: t.incomeSource?.name ?? null,
          otherIncome: t.isOtherIncome,
        })),
        completedMonths: completed.map((c) => c.month),
      }
    },

    restore: async (userId, backup) =>
      // One database transaction: if anything fails, the user's old data is untouched
      db.$transaction(async (tx) => {
        await tx.transaction.deleteMany({ where: { userId } })
        await tx.account.deleteMany({ where: { userId } })
        await tx.category.deleteMany({ where: { userId } })
        await tx.incomeSource.deleteMany({ where: { userId } })
        await tx.otherIncome.deleteMany({ where: { userId } })
        await tx.planSettings.deleteMany({ where: { userId } })
        await tx.asset.deleteMany({ where: { userId } })
        await tx.completedMonth.deleteMany({ where: { userId } })
        await tx.completedMonth.createMany({ data: backup.completedMonths.map((month) => ({ userId, month })) })
        for (const asset of backup.plan.assets) {
          await tx.asset.create({
            data: { userId, name: asset.name, kind: asset.kind, closed: asset.closed, values: { create: asset.values.map((v) => ({ date: toDay(v.date), valueCents: v.valueCents })) } },
          })
        }
        const { paycheck, netWorthGoal } = backup.plan
        if (paycheck || netWorthGoal) {
          await tx.planSettings.create({
            data: {
              userId,
              paycheck: paycheck ?? undefined,
              netWorthGoalCents: netWorthGoal?.amountCents ?? null,
              netWorthGoalDate: netWorthGoal?.date ? toDay(netWorthGoal.date) : null,
            },
          })
        }
        const sourceIdByName = new Map<string, string>()
        for (const source of backup.income.sources) {
          const created = await tx.incomeSource.create({
            data: { userId, name: source.name, amounts: { create: source.amounts } },
            select: { id: true },
          })
          sourceIdByName.set(source.name, created.id)
        }
        await tx.otherIncome.createMany({ data: backup.income.other.map((o) => ({ userId, ...o })) })

        const accountIdByName = new Map<string, string>()
        for (const { inAccount: _inAccount, ...a } of backup.accounts) {
          const created = await tx.account.create({
            data: { userId, ...a, startDate: toDay(a.startDate), targetDate: a.targetDate ? toDay(a.targetDate) : null },
            select: { id: true },
          })
          accountIdByName.set(a.name, created.id)
        }
        // Then put each bucket in its bank account, now that every account exists
        for (const a of backup.accounts) {
          if (a.inAccount === null) continue
          await tx.account.update({ where: { id: accountIdByName.get(a.name)! }, data: { parentAccountId: accountIdByName.get(a.inAccount)! } })
        }

        const idByName = new Map<string, string>()
        for (const c of backup.categories) {
          const created = await tx.category.create({
            data: {
              userId,
              name: c.name,
              kind: c.kind,
              frequencyMonths: c.frequencyMonths,
              nextDueDate: c.nextDueDate ? toDay(c.nextDueDate) : null,
              createdAt: toDay(c.createdOn),
              budgets: { create: c.budgets.map(budgetRowData) },
            },
            select: { id: true },
          })
          idByName.set(c.name, created.id)
        }

        await tx.transaction.createMany({
          data: backup.transactions.map((t) => ({
            userId,
            date: toDay(t.date),
            description: t.description,
            amountCents: t.amountCents,
            categoryId: t.category === null ? null : idByName.get(t.category)!,
            accountId: accountIdByName.get(t.account)!,
            transferAccountId: t.transferTo === null ? null : accountIdByName.get(t.transferTo)!,
            incomeSourceId: t.incomeSource === null ? null : sourceIdByName.get(t.incomeSource)!,
            isOtherIncome: t.otherIncome,
          })),
        })
        return { categories: backup.categories.length, transactions: backup.transactions.length }
      }),
  }
}
