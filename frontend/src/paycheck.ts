import type { PaycheckPlan, PaycheckRates, PaycheckScenario, PaychecksPerYear } from './api/types'

export const PAY_SCHEDULES: { perYear: PaychecksPerYear; label: string }[] = [
  { perYear: 12, label: 'Monthly' },
  { perYear: 24, label: 'Twice a month' },
  { perYear: 26, label: 'Every 2 weeks' },
  { perYear: 52, label: 'Weekly' },
]

// A starting point before anything is saved: typical US rates (Social Security, Medicare, a
// middle federal bracket, Michigan's income tax), to change to match a real paystub
export const DEFAULT_PLAN: PaycheckPlan = {
  scenarios: [{ name: 'Current', salaryCents: 6_000_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 0 }],
  rates: { socialSecurityPercent: 6.2, medicarePercent: 1.45, federalPercent: 12, statePercent: 4.25 },
  housingCents: null,
}

export type Paycheck = {
  grossCents: number // each check, before anything comes out
  socialSecurityCents: number
  medicareCents: number
  federalCents: number
  stateCents: number
  retirementCents: number // traditional plus Roth 401(k)
  netCents: number // take-home per check
  monthlyNetCents: number // take-home per month
}

const share = (cents: number, percent: number) => Math.round((cents * percent) / 100)

// One paycheck, worked out like the spreadsheet: each tax and the 401(k) is a flat share of the
// check, and take-home is what's left. A month's take-home spreads a year's checks over 12 months.
export function paycheckOf(scenario: PaycheckScenario, rates: PaycheckRates): Paycheck {
  const grossCents = Math.round(scenario.salaryCents / scenario.paychecksPerYear)
  const socialSecurityCents = share(grossCents, rates.socialSecurityPercent)
  const medicareCents = share(grossCents, rates.medicarePercent)
  const federalCents = share(grossCents, rates.federalPercent)
  const stateCents = share(grossCents, rates.statePercent)
  const retirementCents = share(grossCents, scenario.traditional401kPercent + scenario.roth401kPercent)
  const netCents = grossCents - socialSecurityCents - medicareCents - federalCents - stateCents - retirementCents
  return {
    grossCents,
    socialSecurityCents,
    medicareCents,
    federalCents,
    stateCents,
    retirementCents,
    netCents,
    monthlyNetCents: Math.round((netCents * scenario.paychecksPerYear) / 12),
  }
}
