import type { FilingStatus, PaycheckPlan, PaycheckRates, PaycheckScenario, PaychecksPerYear } from './api/types'

export const PAY_SCHEDULES: { perYear: PaychecksPerYear; label: string }[] = [
  { perYear: 12, label: 'Monthly' },
  { perYear: 24, label: 'Twice a month' },
  { perYear: 26, label: 'Every 2 weeks' },
  { perYear: 52, label: 'Weekly' },
]

export const FILING_STATUSES: { status: FilingStatus; label: string }[] = [
  { status: 'SINGLE', label: 'Single' },
  { status: 'JOINT', label: 'Married filing jointly' },
  { status: 'HEAD', label: 'Head of household' },
]

// A starting point before anything is saved: typical US rates (Social Security, Medicare,
// Michigan's income tax), to change to match a real paystub
export const DEFAULT_PLAN: PaycheckPlan = {
  scenarios: [{ name: 'Current', salaryCents: 6_000_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 0, insuranceCents: 0 }],
  rates: { socialSecurityPercent: 6.2, medicarePercent: 1.45, filingStatus: 'SINGLE', statePercent: 4.25 },
  housingCents: null,
}

export type Paycheck = {
  grossCents: number // each check, before anything comes out
  socialSecurityCents: number
  medicareCents: number
  federalCents: number
  stateCents: number
  insuranceCents: number
  retirementCents: number // traditional plus Roth 401(k)
  netCents: number // take-home per check
  monthlyNetCents: number // take-home per month
}

const share = (cents: number, percent: number) => Math.round((cents * percent) / 100)

// The 2026 federal income tax (IRS Rev. Proc. 2025-32): the standard deduction, and each rate
// with the income where it starts, in dollars. Update these each year.
export const TAX_YEAR = 2026
const STANDARD_DEDUCTION: Record<FilingStatus, number> = { SINGLE: 16_100, JOINT: 32_200, HEAD: 24_150 }
const BRACKETS: Record<FilingStatus, [number, number][]> = {
  SINGLE: [[0, 10], [12_400, 12], [50_400, 22], [105_700, 24], [201_775, 32], [256_225, 35], [640_600, 37]],
  JOINT: [[0, 10], [24_800, 12], [100_800, 22], [211_400, 24], [403_550, 32], [512_450, 35], [768_700, 37]],
  HEAD: [[0, 10], [17_700, 12], [67_450, 22], [105_700, 24], [201_750, 32], [256_200, 35], [640_600, 37]],
}

// A year's federal income tax on a salary, after what comes out before taxes (traditional 401(k),
// insurance) and the standard deduction. Assumes the salary is the only income.
export function federalTaxCents(salaryCents: number, beforeTaxCents: number, status: FilingStatus): number {
  const taxable = Math.max(0, salaryCents - beforeTaxCents - STANDARD_DEDUCTION[status] * 100)
  const brackets = BRACKETS[status]
  let tax = 0
  for (const [i, [start, percent]] of brackets.entries()) {
    const end = i + 1 < brackets.length ? brackets[i + 1][0] * 100 : Infinity
    if (taxable <= start * 100) break
    tax += ((Math.min(taxable, end) - start * 100) * percent) / 100
  }
  return Math.round(tax)
}

// One paycheck. Insurance comes out before every tax, and a traditional 401(k) before income taxes
// (not Social Security or Medicare), like a real paystub. Social Security, Medicare, and state tax
// are flat shares of what's left to tax; federal tax is the year's tax spread over the checks.
// Take-home is what's left. A month's take-home spreads a year's checks over 12 months.
export function paycheckOf(scenario: PaycheckScenario, rates: PaycheckRates): Paycheck {
  const grossCents = Math.round(scenario.salaryCents / scenario.paychecksPerYear)
  const insuranceCents = Math.min(scenario.insuranceCents, grossCents)
  const traditionalCents = share(grossCents, scenario.traditional401kPercent)
  const payrollTaxed = grossCents - insuranceCents
  const incomeTaxed = Math.max(0, payrollTaxed - traditionalCents)
  const socialSecurityCents = share(payrollTaxed, rates.socialSecurityPercent)
  const medicareCents = share(payrollTaxed, rates.medicarePercent)
  const beforeTaxPerYear = (traditionalCents + insuranceCents) * scenario.paychecksPerYear
  const federalCents = Math.round(federalTaxCents(scenario.salaryCents, beforeTaxPerYear, rates.filingStatus) / scenario.paychecksPerYear)
  const stateCents = share(incomeTaxed, rates.statePercent)
  const retirementCents = share(grossCents, scenario.traditional401kPercent + scenario.roth401kPercent)
  const netCents = grossCents - insuranceCents - socialSecurityCents - medicareCents - federalCents - stateCents - retirementCents
  return {
    grossCents,
    socialSecurityCents,
    medicareCents,
    federalCents,
    stateCents,
    insuranceCents,
    retirementCents,
    netCents,
    monthlyNetCents: Math.round((netCents * scenario.paychecksPerYear) / 12),
  }
}
