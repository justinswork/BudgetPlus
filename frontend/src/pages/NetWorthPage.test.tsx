import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NetWorthMonth } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { NetWorthPage } from './NetWorthPage'

const month = (m: string, assets: number, debts: number): NetWorthMonth => ({ month: m, assetsCents: assets, debtsCents: debts, netWorthCents: assets - debts })

// Two years, ending at $12,000 have and $1,500 owed
const months = Array.from({ length: 24 }, (_, i) => {
  const y = 2024 + Math.floor(i / 12)
  const m = String((i % 12) + 1).padStart(2, '0')
  return month(`${y}-${m}`, 500000 + i * 30000, i === 23 ? 150000 : 0)
})

function renderPage(data: NetWorthMonth[] = months) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ months: data }))))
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
})
