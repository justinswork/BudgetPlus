import { describe, expect, it } from 'vitest'
import { paycheckOf } from './paycheck'

const rates = { socialSecurityPercent: 7.5, medicarePercent: 1.5314, federalPercent: 15, statePercent: 5 }

describe('paycheckOf', () => {
  it('works out a check like the spreadsheet: flat shares of each check', () => {
    // $101,000 paid twice a month with 5% to a Roth 401(k)
    const check = paycheckOf({ name: 'Current', salaryCents: 10_100_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 5 }, rates)

    expect(check).toEqual({
      grossCents: 420833, // $101,000 / 12 / 2
      socialSecurityCents: 31562,
      medicareCents: 6445,
      federalCents: 63125,
      stateCents: 21042,
      retirementCents: 21042,
      netCents: 277617,
      monthlyNetCents: 555234,
    })
  })

  it('spreads every-two-weeks checks over the year', () => {
    const check = paycheckOf({ name: 'X', salaryCents: 5_200_000, paychecksPerYear: 26, traditional401kPercent: 0, roth401kPercent: 0 }, { ...rates, socialSecurityPercent: 0, medicarePercent: 0, federalPercent: 0, statePercent: 0 })

    expect(check.grossCents).toBe(200000)
    expect(check.monthlyNetCents).toBe(433333) // 26 checks of $2,000 over 12 months
  })
})
