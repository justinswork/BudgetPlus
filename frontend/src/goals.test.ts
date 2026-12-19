import { describe, expect, it } from 'vitest'
import { monthlyPace, monthReached, monthsUntil, neededPerMonth } from './goals'

describe('goals', () => {
  it('counts whole months to a goal', () => {
    expect(monthsUntil('2026-11-21', '2027-06-01')).toBe(7)
    expect(monthsUntil('2026-11-21', '2026-11-30')).toBe(0)
    expect(monthsUntil('2026-11-21', '2026-09-01')).toBe(-2)
  })

  it('spreads what is left over the months to go', () => {
    expect(neededPerMonth(100000, 400000, '2026-11-21', '2027-05-01')).toBe(50000) // $3,000 over 6 months
    expect(neededPerMonth(100000, 400000, '2026-11-21', '2026-11-30')).toBe(300000) // due this month: all of it
    expect(neededPerMonth(500000, 400000, '2026-11-21', '2027-05-01')).toBe(0) // already there
    expect(neededPerMonth(100000, 400000, '2026-11-21', '2026-01-01')).toBeNull() // the date has passed
  })

  it('averages the last year of net worth changes', () => {
    const months = Array.from({ length: 20 }, (_, i) => ({ month: `m${i}`, assetsCents: 0, debtsCents: 0, netWorthCents: i * 10000 }))
    expect(monthlyPace(months)).toBe(10000)
    expect(monthlyPace(months.slice(0, 1))).toBeNull()
  })

  it('finds the month a pace reaches the goal', () => {
    expect(monthReached(100000, 400000, 50000, '2026-11')).toBe('2027-05')
    expect(monthReached(500000, 400000, 50000, '2026-11')).toBe('2026-11')
    expect(monthReached(100000, 400000, -5, '2026-11')).toBeNull()
  })
})
