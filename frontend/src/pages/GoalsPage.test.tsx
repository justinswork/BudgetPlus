import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account, NetWorthGoal, NetWorthMonth } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { formatMonth, monthOf, shiftMonth, today } from '../dates'
import { GoalsPage } from './GoalsPage'

const thisMonth = monthOf(today())
const savings: Account = { id: 'savings', name: 'Savings', type: 'BANK', startingBalanceCents: 0, startDate: '2020-01-01', closed: false, parentAccountId: null, targetCents: null, targetDate: null, balanceCents: 0 }
const house: Account = { ...savings, id: 'house', name: 'House', type: 'FUND', parentAccountId: 'savings', balanceCents: 1_000_000, targetCents: 4_000_000, targetDate: `${shiftMonth(thisMonth, 10)}-01` }
const fun: Account = { ...savings, id: 'fun', name: 'Fun money', type: 'FUND', parentAccountId: 'savings', balanceCents: 20000 }

// A year of net worth growing $1,000 a month, ending at $50,000
const months: NetWorthMonth[] = Array.from({ length: 13 }, (_, i) => {
  const cents = 3_800_000 + i * 100_000
  return { month: shiftMonth(thisMonth, i - 12), assetsCents: cents, debtsCents: 0, netWorthCents: cents }
})

let goal: NetWorthGoal | null
let fetchMock: ReturnType<typeof vi.fn>

function renderPage() {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      goal = body.amountCents === null ? null : body
      return Promise.resolve(Response.json(goal))
    }
    if (init?.method === 'PATCH') return Promise.resolve(Response.json({}))
    if (url === '/api/plan') return Promise.resolve(Response.json({ paycheck: null, netWorthGoal: goal }))
    if (url === '/api/plan/net-worth') return Promise.resolve(Response.json({ months }))
    return Promise.resolve(Response.json([savings, house, fun]))
  })
  vi.stubGlobal('fetch', fetchMock)
  const auth: AuthState = {
    user: { email: 'test@example.com', displayName: 'Test User' },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn().mockResolvedValue('test-token'),
  }
  return render(
    <AuthContext.Provider value={auth}>
      <GoalsPage />
    </AuthContext.Provider>,
  )
}

const bucketRow = (name: string) => screen.getByText(name, { selector: '.goal-bucket-name' }).closest('tr')!

describe('GoalsPage', () => {
  beforeEach(() => {
    goal = null
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows how far along each bucket goal is and what it takes each month', async () => {
    renderPage()
    await screen.findByText('House')

    expect(bucketRow('House')).toHaveTextContent('$10,000.00')
    expect(bucketRow('House')).toHaveTextContent('25%')
    expect(bucketRow('House')).toHaveTextContent('$3,000.00') // $30,000 to go over 10 months
    expect(bucketRow('Fun money')).toHaveTextContent('No goal')
  })

  it('sets a net worth goal and shows the pace toward it', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '+ Set a net worth goal' }))
    const form = screen.getByRole('form', { name: 'Net worth goal' })

    fireEvent.change(within(form).getByLabelText('Goal ($)'), { target: { value: '100,000' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('50% of the way there')).toBeInTheDocument()
    // $50,000 to go at $1,000 a month
    expect(screen.getByText(`At your pace of +$1,000.00 a month, around ${formatMonth(shiftMonth(thisMonth, 50))}`)).toBeInTheDocument()
    expect(goal).toEqual({ amountCents: 10_000_000, date: null })
  })

  it("sets a bucket's goal", async () => {
    renderPage()
    await screen.findByText('Fun money')

    fireEvent.click(screen.getByRole('button', { name: 'Set goal for Fun money' }))
    const form = screen.getByRole('form', { name: 'Goal for Fun money' })
    fireEvent.change(within(form).getByLabelText('Goal ($)'), { target: { value: '500' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    const [url, init] = fetchMock.mock.calls.find(([, i]) => i?.method === 'PATCH')!
    expect(url).toBe('/api/accounts/fun')
    expect(JSON.parse(String(init.body))).toEqual({ targetCents: 50000, targetDate: null })
  })

  it('points out a goal that is not an amount', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '+ Set a net worth goal' }))

    fireEvent.change(screen.getByLabelText('Goal ($)'), { target: { value: 'lots' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Enter the goal like 5000 or 5,000.')
  })
})
