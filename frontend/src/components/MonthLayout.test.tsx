import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthState } from '../auth/authContext'
import { formatMonth, monthOf, shiftMonth, today } from '../dates'
import { useMonth } from '../useMonth'
import { MonthLayout } from './MonthLayout'

const thisMonth = monthOf(today())
const lastMonth = shiftMonth(thisMonth, -1)

// Stands in for a month page: shows the month it gets and the address
function FakePage({ name }: { name: string }) {
  const [month] = useMonth()
  const location = useLocation()
  return (
    <p>
      {name} for {month} at {location.pathname + location.search}
    </p>
  )
}

let fetchMock: ReturnType<typeof vi.fn>

// The API remembers which months are complete, starting with `completed`
function fakeApi(completed: string[] = []) {
  const months = new Set(completed)
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const month = url.match(/\/months\/completed\/(.+)$/)?.[1]
    if (month && init?.method === 'PUT') months.add(month)
    if (month && init?.method === 'DELETE') months.delete(month)
    return Promise.resolve(Response.json({ months: [...months].sort() }))
  })
  vi.stubGlobal('fetch', fetchMock)
}

function renderMonthView(address = '/', completed: string[] = []) {
  fakeApi(completed)
  const auth: AuthState = {
    user: { email: 'test@example.com', displayName: 'Test User' },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn().mockResolvedValue('test-token'),
  }
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route element={<MonthLayout />}>
            <Route index element={<FakePage name="Dashboard" />} />
            <Route path="transactions" element={<FakePage name="Transactions" />} />
            <Route path="bills" element={<FakePage name="Bills" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('MonthLayout', () => {
  it('shows this month and its tabs', () => {
    renderMonthView()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(formatMonth(thisMonth))
    expect(screen.getByText(`Dashboard for ${thisMonth} at /`)).toBeInTheDocument()
    const tabs = within(screen.getByRole('navigation', { name: 'Month views' })).getAllByRole('link')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Dashboard', 'Transactions', 'Bills'])
  })

  it('moves a month with the arrows and keeps it across tabs', () => {
    renderMonthView()

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByText(`Dashboard for ${lastMonth} at /?month=${lastMonth}`)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Transactions' }))
    expect(screen.getByText(`Transactions for ${lastMonth} at /transactions?month=${lastMonth}`)).toBeInTheDocument()
  })

  it('goes back to this month', () => {
    renderMonthView(`/bills?month=${lastMonth}`)

    fireEvent.click(screen.getByRole('button', { name: new RegExp(formatMonth(lastMonth)) }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Pick a month' })).getByRole('button', { name: 'This month' }))

    expect(screen.getByText(`Bills for ${thisMonth} at /bills`)).toBeInTheDocument()
  })

  it('jumps to a month picked from the calendar', () => {
    renderMonthView()

    fireEvent.click(screen.getByRole('button', { name: new RegExp(formatMonth(thisMonth)) }))
    const calendar = screen.getByRole('dialog', { name: 'Pick a month' })
    fireEvent.click(within(calendar).getByRole('button', { name: 'Previous year' }))
    fireEvent.click(within(calendar).getByRole('button', { name: 'Previous year' }))
    const year = Number(thisMonth.slice(0, 4)) - 2
    fireEvent.click(within(calendar).getByRole('button', { name: formatMonth(`${year}-03`) }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText(`Dashboard for ${year}-03 at /?month=${year}-03`)).toBeInTheDocument()
  })

  it('ignores a month in the address that is not a real month', () => {
    renderMonthView('/?month=2026-13')

    expect(screen.getByText(new RegExp(`Dashboard for ${thisMonth}`))).toBeInTheDocument()
  })

  it('marks the month complete with a green check, and can undo it', async () => {
    renderMonthView(`/?month=${lastMonth}`)

    const toggle = await screen.findByRole('button', { name: 'Mark complete' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)

    const done = await screen.findByRole('button', { name: 'Complete' })
    expect(done).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${formatMonth(lastMonth)}, complete`)
    expect(fetchMock).toHaveBeenCalledWith(`/api/months/completed/${lastMonth}`, expect.objectContaining({ method: 'PUT', headers: expect.objectContaining({ Authorization: 'Bearer test-token' }) }))

    fireEvent.click(done)

    expect(await screen.findByRole('button', { name: 'Mark complete' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent('complete')
    expect(fetchMock).toHaveBeenCalledWith(`/api/months/completed/${lastMonth}`, expect.objectContaining({ method: 'DELETE' }))
  })

  it('shows which months are complete, in the title and the calendar', async () => {
    renderMonthView(`/?month=${lastMonth}`, [lastMonth])

    expect(await screen.findByRole('button', { name: 'Complete' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: new RegExp(formatMonth(lastMonth)) }))
    const calendar = screen.getByRole('dialog', { name: 'Pick a month' })
    expect(within(calendar).getByRole('button', { name: `${formatMonth(lastMonth)}, complete` })).toBeInTheDocument()
    // Months not marked complete keep their plain name
    const other = shiftMonth(lastMonth, lastMonth.endsWith('-01') ? 1 : -1)
    expect(within(calendar).getByRole('button', { name: formatMonth(other) })).toBeInTheDocument()
  })

  it('keeps the month as it was when saving fails', async () => {
    renderMonthView()
    const toggle = await screen.findByRole('button', { name: 'Mark complete' })
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Server error' }, { status: 500 }))

    fireEvent.click(toggle)

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't mark this month complete")
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark complete' })).toBeEnabled())
  })
})
