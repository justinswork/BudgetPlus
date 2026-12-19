import { describe, expect, it } from 'vitest'
import { federalTaxCents, paycheckOf } from './paycheck'

const rates = { socialSecurityPercent: 7.5, medicarePercent: 1.5314, filingStatus: 'SINGLE' as const, statePercent: 5 }

describe('paycheckOf', () => {
  it('works out a check: flat shares, plus federal tax from the brackets', () => {
    // $101,000 paid twice a month with 5% to a Roth 401(k)
    const check = paycheckOf({ name: 'Current', salaryCents: 10_100_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 5, insuranceCents: 0 }, rates)

    expect(check).toEqual({
      grossCents: 420833, // $101,000 / 12 / 2
      socialSecurityCents: 31562,
      medicareCents: 6445,
      federalCents: 55792, // $13,390 a year on $84,900 after the standard deduction
      stateCents: 21042,
      insuranceCents: 0,
      retirementCents: 21042,
      netCents: 284950,
      monthlyNetCents: 569900,
    })
  })

  it('spreads every-two-weeks checks over the year', () => {
    const check = paycheckOf({ name: 'X', salaryCents: 1_300_000, paychecksPerYear: 26, traditional401kPercent: 0, roth401kPercent: 0, insuranceCents: 0 }, { ...rates, socialSecurityPercent: 0, medicarePercent: 0, statePercent: 0 })

    expect(check.grossCents).toBe(50000)
    expect(check.monthlyNetCents).toBe(108333) // 26 checks of $500 over 12 months, under the standard deduction
  })

  it('takes insurance out before every tax, and a traditional 401(k) before income taxes', () => {
    // $101,000 twice a month, 5% to a traditional 401(k), $150 of insurance each check
    const check = paycheckOf(
      { name: 'X', salaryCents: 10_100_000, paychecksPerYear: 24, traditional401kPercent: 5, roth401kPercent: 0, insuranceCents: 15000 },
      { socialSecurityPercent: 6.2, medicarePercent: 1.45, filingStatus: 'SINGLE', statePercent: 4.25 },
    )

    expect(check.socialSecurityCents).toBe(25162) // 6.2% of $4,058.33, after insurance
    expect(check.stateCents).toBe(16354) // 4.25% of $3,847.91, after insurance and the 401(k)
    expect(check.federalCents).toBe(47862)
    expect(check.netCents).toBe(289528)
  })

  it('works out federal tax from the brackets for each filing status', () => {
    expect(federalTaxCents(10_100_000, 0, 'SINGLE')).toBe(1_339_000)
    expect(federalTaxCents(10_100_000, 1_010_000, 'SINGLE')).toBe(1_116_800) // a traditional 401(k) lowers it
    expect(federalTaxCents(10_100_000, 0, 'JOINT')).toBe(776_000)
    expect(federalTaxCents(1_500_000, 0, 'SINGLE')).toBe(0) // under the standard deduction
  })
})
