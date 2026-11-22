import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaycheckPlan, PlanSettings } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { PaycheckPage } from './PaycheckPage'

const saved: PaycheckPlan = {
  scenarios: [{ name: 'Current', salaryCents: 10_100_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 5 }],
  rates: { socialSecurityPercent: 7.5, medicarePercent: 1.5314, federalPercent: 15, statePercent: 5 },
  housingCents: 241300,
}

let settings: PlanSettings
let fetchMock: ReturnType<typeof vi.fn>

function renderPage() {
  fetchMock = vi.fn((_url: string, init?: RequestInit) =>
    Promise.resolve(init?.method === 'PUT' ? Response.json(JSON.parse(String(init.body))) : Response.json(settings)),
  )
  vi.stubGlobal('fetch', fetchMock)
  const auth: AuthState = {
    user: { email: 'test@example.com', displayName: 'Test User' },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn().mockResolvedValue('test-token'),
  }
  return render(
    <AuthContext.Provider value={auth}>
      <PaycheckPage />
    </AuthContext.Provider>,
  )
}

const rowOf = (label: string) => screen.getByRole('rowheader', { name: label }).closest('tr')!

describe('PaycheckPage', () => {
  beforeEach(() => {
    settings = { paycheck: saved, netWorthGoal: null }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('breaks the saved salary down into taxes and take-home pay', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    expect(rowOf('Each check, before taxes')).toHaveTextContent('$4,208.33')
    expect(rowOf('Social Security')).toHaveTextContent('−$315.62')
    expect(rowOf('401(k)')).toHaveTextContent('−$210.42')
    expect(rowOf('Take-home per check')).toHaveTextContent('$2,776.17')
    expect(rowOf('Take-home per month')).toHaveTextContent('$5,552.34')
    expect(rowOf('Housing share of take-home')).toHaveTextContent('43%')
  })

  it('compares a what-if salary with the current one, then saves both', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    fireEvent.click(screen.getByRole('button', { name: '+ Add a what if' }))
    fireEvent.change(screen.getByLabelText('Salary for What if 1'), { target: { value: '140,000' } })

    expect(within(rowOf('Take-home per month')).getAllByRole('cell')[1]).toHaveTextContent('$7,696.32')
    expect(within(rowOf('Compared with current')).getAllByRole('cell')[1]).toHaveTextContent('+$2,143.98 a month')
    expect(screen.getByText('Not saved yet')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Saved')
    const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === 'PUT')!
    expect(JSON.parse(String(init.body)).scenarios.map((s: { name: string; salaryCents: number }) => [s.name, s.salaryCents])).toEqual([
      ['Current', 10_100_000],
      ['What if 1', 14_000_000],
    ])
  })

  it('removes a what-if salary', async () => {
    settings = { paycheck: { ...saved, scenarios: [...saved.scenarios, { ...saved.scenarios[0], name: 'New job' }] }, netWorthGoal: null }
    renderPage()
    await screen.findByDisplayValue('New job')

    fireEvent.click(screen.getByRole('button', { name: 'Remove New job' }))

    expect(screen.queryByDisplayValue('New job')).not.toBeInTheDocument()
  })

  it('starts from typical rates before anything is saved', async () => {
    settings = { paycheck: null, netWorthGoal: null }
    renderPage()

    expect(await screen.findByLabelText('Social Security (%)')).toHaveValue('6.2')
  })

  it('points out a rate that is not a percent', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    fireEvent.change(screen.getByLabelText('Federal (%)'), { target: { value: 'lots' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Enter each tax rate as a percent from 0 to 100.')
  })
})
