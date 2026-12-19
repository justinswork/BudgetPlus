import { Navigate, Route, Routes } from 'react-router'
import { useAuth } from './auth/useAuth'
import { Layout } from './components/Layout'
import { MonthLayout } from './components/MonthLayout'
import { PlanLayout } from './components/PlanLayout'
import { AccountsPage } from './pages/AccountsPage'
import { BillsPage } from './pages/BillsPage'
import { BudgetSetupPage } from './pages/BudgetSetupPage'
import { DashboardPage } from './pages/DashboardPage'
import { ForecastPage } from './pages/ForecastPage'
import { GoalsPage } from './pages/GoalsPage'
import { NetWorthPage } from './pages/NetWorthPage'
import { PaycheckPage } from './pages/PaycheckPage'
import { SettingsPage } from './pages/SettingsPage'
import { SharingPage } from './pages/SharingPage'
import { SignInPage } from './pages/SignInPage'
import { TransactionsPage } from './pages/TransactionsPage'
import { TrendsPage } from './pages/TrendsPage'

function App() {
  const { user } = useAuth()

  if (user === undefined) {
    return <main className="page">Loading…</main>
  }

  if (!user) {
    return <SignInPage />
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route element={<MonthLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="transactions" element={<TransactionsPage />} />
          <Route path="bills" element={<BillsPage />} />
        </Route>
        <Route path="accounts" element={<AccountsPage />} />
        <Route path="trends" element={<TrendsPage />} />
        <Route path="plan" element={<PlanLayout />}>
          <Route index element={<Navigate to="paycheck" replace />} />
          <Route path="paycheck" element={<PaycheckPage />} />
          <Route path="net-worth" element={<NetWorthPage />} />
          <Route path="forecast" element={<ForecastPage />} />
          <Route path="goals" element={<GoalsPage />} />
        </Route>
        <Route path="budget-setup" element={<BudgetSetupPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="sharing" element={<SharingPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default App
