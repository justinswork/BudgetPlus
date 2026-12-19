// Shapes of the data the API sends and receives.

export type User = {
  id: string
  email: string | null
}

// GET /api/sharing: who signs in to this budget (marking you), and invitations not used yet
export type Sharing = {
  members: { id: string; email: string | null; you: boolean }[]
  invites: { id: string; email: string }[]
}

// GET /api/sharing/received: an invitation to join someone else's budget. `replacesYourBudget`:
// nobody else uses yours, so joining deletes it.
export type ReceivedInvite = { id: string; from: string | null; replacesYourBudget: boolean }

// GET /api/income?month=: a month's income. `sources` are the ones paying that month, each
// carried over from the month it was last set in (`setIn`); other income is for that month only.
export type MonthIncome = {
  month: string
  sources: { id: string; name: string; amountCents: number; setIn: string }[]
  otherCents: number
  totalCents: number | null // null when there's no income at all yet
}

export type CategoryKind = 'BILL' | 'EXPENSE'

// How a category's monthly amount is decided. Bills always use FIXED (their estimate).
export type BudgetType = 'FIXED' | 'PERCENT_OF_INCOME' | 'REMAINDER'

export type BudgetSettings = {
  budgetType: BudgetType
  budgetCents: number | null // FIXED: the amount; for a bill, the estimate each time it's due
  budgetPercent: number | null // PERCENT_OF_INCOME: e.g. 12.5 for 12.5%
  frequencyMonths: number // bills only: 1 = monthly, 6 = every 6 months
  nextDueDate: string | null // bills only: YYYY-MM-DD, required when not monthly
}

export type Category = {
  id: string
  name: string
  kind: CategoryKind
} & BudgetSettings

export type CategoryChanges = Partial<Omit<Category, 'id'>>

export type Transaction = {
  id: string
  date: string // YYYY-MM-DD
  description: string
  amountCents: number // positive = spent, negative = money back
  categoryId: string | null
  accountId: string
  // For a transfer: the amount moved from accountId to this account. Transfers have no category
  // and aren't spending.
  transferAccountId: string | null
  // For money in: the income source it's from, or marked as other income. Income has no category,
  // isn't spending, and its amount is negative (money in).
  incomeSourceId: string | null
  isOtherIncome: boolean
}

// Without an account, the API puts a transaction in the main bank account
export type TransactionInput = Omit<Transaction, 'id' | 'accountId' | 'transferAccountId' | 'incomeSourceId' | 'isOtherIncome'> & {
  accountId?: string
  transferAccountId?: string | null
  incomeSourceId?: string | null
  isOtherIncome?: boolean
}

// GET /api/income/sources: every income source the user has had
export type IncomeSourceName = { id: string; name: string }

// GET /api/accounts: where money is kept, each with its balance. Balances are what you have, so a
// credit card's is negative (what you owe).
export type AccountType = 'BANK' | 'CREDIT_CARD' | 'FUND'

export type AccountInput = {
  name: string
  type: AccountType
  startingBalanceCents: number
  startDate: string // YYYY-MM-DD: the day the starting balance is from
  parentAccountId?: string | null // buckets only: the bank account it's in
}

export type Account = AccountInput & {
  id: string
  closed: boolean // no longer used: keeps its transactions but isn't offered for new ones
  parentAccountId: string | null // buckets only: the bank account it's in
  targetCents: number | null // buckets only: a goal to save up to
  targetDate: string | null // buckets only: when the goal is for, YYYY-MM-DD
  balanceCents: number // the starting balance plus everything from the start date on
}

// GET /api/summary?month=YYYY-MM: one month at a glance

export type ExpenseStatus = {
  type: 'expense'
  limitCents: number | null
  spentCents: number
  leftCents: number | null // negative when over
  state: 'under' | 'over' | 'noLimit'
}

export type BillStatus = {
  type: 'bill'
  estimateCents: number | null
  paidCents: number
  differenceCents: number // paid minus estimate once paid; positive = came in higher
  state: 'paid' | 'pending'
}

export type FundMonth = {
  setAsideCents: number
  balanceCents: number
  nextDueDate: string // YYYY-MM-DD
  monthsLeft: number
  paidCents: number
  remainderChangeCents: number
}

// A bill paid every few months, saved for monthly
export type FundBillStatus = {
  type: 'fundBill'
  setAsideCents: number | null
  targetCents: number | null // the full bill the fund is saving toward
  frequencyMonths: number // how often it's due, e.g. 6
  fund?: FundMonth
}

export type CategorySummary = Pick<Category, 'id' | 'name' | 'kind' | 'budgetType'> &
  (ExpenseStatus | BillStatus | FundBillStatus)

export type MonthSummary = {
  month: string
  incomeCents: number | null
  remainderCents: number | null
  overPlannedCents: number
  billDifferenceCents: number
  uncategorizedCents: number
  totals: {
    billsPlannedCents: number
    billsPaidCents: number
    monthlyBillsPaid: number
    monthlyBills: number
    expensesLimitCents: number
    expensesSpentCents: number
  }
  categories: CategorySummary[]
  // Income planned for the month and what has come in so far
  income: IncomeSummary
}

export type IncomeSummary = {
  plannedCents: number | null
  receivedCents: number
  sources: { id: string; name: string; plannedCents: number; receivedCents: number }[]
  other: { plannedCents: number; receivedCents: number }
}

// GET /api/spending: totals for the spending charts
export type MonthSpending = {
  month: string // YYYY-MM
  billsCents: number
  expensesCents: number // includes uncategorized spending
  incomeCents: number | null // that month's income
}

export type CategorySpending = {
  id: string | null // null = uncategorized
  name: string
  kind: CategoryKind | null
  spentCents: number
  byMonthCents: number[] // same order as `months`
}

export type SpendingSummary = {
  months: MonthSpending[]
  categories: CategorySpending[] // largest first
}

// GET /api/plan and PUT /api/plan/paycheck: the paycheck calculator

export type PaychecksPerYear = 12 | 24 | 26 | 52

export type PaycheckScenario = {
  name: string
  salaryCents: number // per year
  paychecksPerYear: PaychecksPerYear
  traditional401kPercent: number
  roth401kPercent: number
  insuranceCents: number // each check, taken out before all taxes
}

export type FilingStatus = 'SINGLE' | 'JOINT' | 'HEAD'

// Flat shares of each check, as percents (6.2 = 6.2%). Federal tax comes from the tax brackets
// for the filing status.
export type PaycheckRates = {
  socialSecurityPercent: number
  medicarePercent: number
  filingStatus: FilingStatus
  statePercent: number
}

export type PaycheckPlan = {
  scenarios: PaycheckScenario[] // the first is the current salary
  rates: PaycheckRates
  housingCents: number | null // monthly rent or mortgage
}

export type NetWorthGoal = { amountCents: number; date: string | null }

export type PlanSettings = { paycheck: PaycheckPlan | null; netWorthGoal: NetWorthGoal | null }

// GET /api/plan/net-worth
export type NetWorthMonth = {
  month: string // YYYY-MM
  assetsCents: number // accounts, plus things owned like a home
  debtsCents: number // owed on cards and loans, as a positive amount
  netWorthCents: number
}

// GET /api/plan/assets: things owned or owed outside of accounts, with values typed in now and then
export type AssetKind = 'OWN' | 'OWE'
// values oldest first; a closed one (sold, paid off) is listed apart but its values still count
export type Asset = { id: string; name: string; kind: AssetKind; closed: boolean; values: { date: string; valueCents: number }[] }
