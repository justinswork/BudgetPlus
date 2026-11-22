import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Asset, NetWorthMonth } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { NetWorthPage } from './NetWorthPage'

const month = (m: string, assets: number, debts: number): NetWorthMonth => ({ month: m, assetsCents: assets, debtsCents: debts, netWorthCents: assets - debts })

// Two years, ending at $12,000 have and $1,500 owed
const months = Array.from({ length: 24 }, (_, i) => {
  const y = 2024 + Math.floor(i / 12)
  const m = String((i % 12) + 1).padStart(2, '0')
  return month(`${y}-${m}`, 500000 + i * 30000, i === 23 ? 150000 : 0)
})

const home: Asset = {
  id: 'home',
  name: 'Home',
  kind: 'OWN',
  closed: false,
  values: [
    { date: '2024-05-01', valueCents: 30_000_000 },
    { date: '2025-11-01', valueCents: 34_000_000 },
  ],
}
const mortgage: Asset = { id: 'mortgage', name: 'Mortgage', kind: 'OWE', closed: false, values: [{ date: '2025-10-01', valueCents: 25_000_000 }] }

let fetchMock: ReturnType<typeof vi.fn>

function renderPage(data: NetWorthMonth[] = months, assets: Asset[] = []) {
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method) return Promise.resolve(init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({}))
    return Promise.resolve(Response.json(url === '/api/plan/assets' ? assets : { months: data }))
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
      <NetWorthPage />
    </AuthContext.Provider>,
  )
}

describe('NetWorthPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows net worth now, what you have and owe, and the change over all the months', async () => {
    renderPage()
    const tiles = within(await screen.findByRole('region', { name: 'Net worth now' }))

    expect(tiles.getByText('$10,400.00')).toBeInTheDocument()
    expect(tiles.getByText('$11,900.00')).toBeInTheDocument()
    expect(tiles.getByText('· $1,500.00')).toBeInTheDocument()
    expect(tiles.getByText('+$5,400.00')).toBeInTheDocument()
    expect(tiles.getByText('since January 2024')).toBeInTheDocument()
  })

  it('narrows the change to the last year', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'Net worth now' })

    fireEvent.click(screen.getByRole('button', { name: '1 year' }))

    expect(screen.getByText('since January 2025')).toBeInTheDocument()
    expect(screen.getAllByRole('row').length).toBe(13) // a heading row and 12 months in the table for screen readers
  })

  it('asks for accounts when there are none', async () => {
    renderPage([])

    expect(await screen.findByText(/Add your accounts on the Accounts page/)).toBeInTheDocument()
  })

  const sent = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method).map(([url, init]) => [url, init.body ? JSON.parse(String(init.body)) : undefined])

  it('adds a home', async () => {
    renderPage()
    const form = await screen.findByRole('form', { name: 'Add an asset or loan' })

    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Home' } })
    fireEvent.change(within(form).getByLabelText('Worth'), { target: { value: '340,000' } })
    fireEvent.change(within(form).getByLabelText('As of'), { target: { value: '2025-11-01' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Add' }))

    await vi.waitFor(() => expect(sent('POST')).toEqual([['/api/plan/assets', { name: 'Home', kind: 'OWN', valueCents: 34_000_000, date: '2025-11-01' }]]))
  })

  it('lists assets and loans at their latest value, with what owned less owed comes to', async () => {
    renderPage(months, [home, mortgage])
    const homeRow = (await screen.findByText('Home', { selector: '.asset-name' })).closest('tr')!

    expect(homeRow.closest('tbody')).toHaveTextContent('Assets (what you own)')
    expect(homeRow).toHaveTextContent('$340,000.00')
    const mortgageRow = screen.getByText('Mortgage', { selector: '.asset-name' }).closest('tr')!
    expect(mortgageRow.closest('tbody')).toHaveTextContent('Loans (what you owe)')
    expect(mortgageRow).toHaveTextContent('−$250,000.00')
    expect(homeRow).toHaveTextContent('Nov 1, 2025')
    expect(screen.getByText('Owned less owed').closest('tr')).toHaveTextContent('$90,000.00')
  })

  it("updates a home's value as of today", async () => {
    renderPage(months, [home])
    fireEvent.click(await screen.findByRole('button', { name: 'Update Home' }))

    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '350,000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(sent('PUT')).toHaveLength(1))
    expect(sent('PUT')[0]).toEqual(['/api/plan/assets/home/values', { date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), valueCents: 35_000_000 }])
    expect(sent('PATCH')).toEqual([])
  })

  it('closes a loan, setting it to $0 as of today', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    renderPage(months, [home, mortgage])
    fireEvent.click(await screen.findByRole('button', { name: 'Close Mortgage' }))

    await vi.waitFor(() => expect(sent('PUT')).toHaveLength(1))
    expect(sent('PATCH')).toEqual([['/api/plan/assets/mortgage', { closed: true }]])
    expect(sent('PUT')[0]).toEqual(['/api/plan/assets/mortgage/values', { date: expect.any(String), valueCents: 0 }])
  })

  it('lists closed ones apart, and reopens one', async () => {
    renderPage(months, [home, { ...mortgage, closed: true, values: [...mortgage.values, { date: '2026-01-01', valueCents: 0 }] }])
    const closedCard = within(await screen.findByRole('region', { name: 'Closed assets and loans' }))

    expect(closedCard.getByText('Mortgage')).toBeInTheDocument()
    expect(screen.getByText('Owned less owed').closest('tr')).toHaveTextContent('$340,000.00')
    fireEvent.click(closedCard.getByRole('button', { name: 'Reopen Mortgage' }))

    await vi.waitFor(() => expect(sent('PATCH')).toEqual([['/api/plan/assets/mortgage', { closed: false }]]))
  })

  it('shows past values and removes one', async () => {
    renderPage(months, [home])
    fireEvent.click(await screen.findByRole('button', { name: 'Show history for Home' }))

    fireEvent.click(screen.getByRole('button', { name: 'Remove the May 1, 2024 value of Home' }))

    await vi.waitFor(() => expect(sent('DELETE')).toEqual([['/api/plan/assets/home/values/2024-05-01', undefined]]))
  })
})
