import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaycheckPlan, PlanSettings } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { PaycheckPage } from './PaycheckPage'

const saved: PaycheckPlan = {
  scenarios: [{ name: 'Current', salaryCents: 10_100_000, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 5, insuranceCents: 0 }],
  rates: { socialSecurityPercent: 7.5, medicarePercent: 1.5314, filingStatus: 'SINGLE', statePercent: 5 },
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
    expect(rowOf('Federal')).toHaveTextContent('−$557.92')
    expect(rowOf('401(k)')).toHaveTextContent('−$210.42')
    expect(rowOf('Take-home per check')).toHaveTextContent('$2,849.50')
    expect(rowOf('Take-home per month')).toHaveTextContent('$5,699.00')
    expect(rowOf('Housing share of take-home')).toHaveTextContent('42%')
  })

  it('compares a what-if salary with the current one, then saves both', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    fireEvent.click(screen.getByRole('button', { name: '+ Add a what if' }))
    fireEvent.change(screen.getByLabelText('Salary for What if 1'), { target: { value: '140,000' } })

    expect(within(rowOf('Take-home per month')).getAllByRole('cell')[1]).toHaveTextContent('$7,585.16')
    expect(within(rowOf('Compared with current')).getAllByRole('cell')[1]).toHaveTextContent('+$1,886.16 a month')

    // Saves by itself a moment after the last change
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'PUT')).toBe(true), { timeout: 2000 })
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

  it('works out federal tax for the filing status', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    fireEvent.change(screen.getByLabelText('Filing status'), { target: { value: 'JOINT' } })

    expect(rowOf('Federal')).toHaveTextContent('−$323.33') // $7,760 a year over 24 checks
  })

  it('takes insurance out of each check', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    fireEvent.change(screen.getByLabelText('Insurance per check for Current'), { target: { value: '150' } })

    expect(rowOf('Insurance')).toHaveTextContent('−$150.00')
    expect(rowOf('Social Security')).toHaveTextContent('−$304.37') // 7.5% of $4,058.33
  })

  it('points out a rate that is not a percent', async () => {
    renderPage()
    await screen.findByDisplayValue('Current')

    fireEvent.change(screen.getByLabelText('State (%)'), { target: { value: 'lots' } })

    expect(await screen.findByRole('alert', {}, { timeout: 2000 })).toHaveTextContent('Enter each tax rate as a percent from 0 to 100.')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })
})
