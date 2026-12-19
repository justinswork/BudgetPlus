// Goals: how far along a goal is, what it takes each month to reach it on time, and when the
// current pace gets there.

import type { NetWorthMonth } from './api/types'
import { monthOf, shiftMonth } from './dates'

// Whole months from this month to the goal's month: 0 when the goal is this month, negative once past
export function monthsUntil(today: string, goalDate: string): number {
  const [ty, tm] = monthOf(today).split('-').map(Number)
  const [gy, gm] = monthOf(goalDate).split('-').map(Number)
  return gy * 12 + gm - (ty * 12 + tm)
}

// What to put toward a goal each month to reach it by its date: the rest of it spread over the
// months left (at least one). Zero once it's reached; null when the date has passed.
export function neededPerMonth(savedCents: number, goalCents: number, today: string, goalDate: string): number | null {
  const left = goalCents - savedCents
  if (left <= 0) return 0
  const months = monthsUntil(today, goalDate)
  if (months < 0) return null
  return Math.ceil(left / Math.max(1, months))
}

// The average change in net worth over the last year (or as many months as there are)
export function monthlyPace(months: NetWorthMonth[]): number | null {
  const recent = months.slice(-13)
  if (recent.length < 2) return null
  return Math.round((recent[recent.length - 1].netWorthCents - recent[0].netWorthCents) / (recent.length - 1))
}

// The month the pace reaches the goal, or null if it never would (no growth)
export function monthReached(nowCents: number, goalCents: number, paceCents: number | null, thisMonth: string): string | null {
  if (nowCents >= goalCents) return thisMonth
  if (!paceCents || paceCents <= 0) return null
  return shiftMonth(thisMonth, Math.ceil((goalCents - nowCents) / paceCents))
}
