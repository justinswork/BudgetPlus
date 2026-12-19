import { createAccountStore } from './accounts.ts'
import { createApp } from './app.ts'
import { createFirebaseTokenVerifier } from './auth.ts'
import { createBackupStore } from './backup.ts'
import { createCategoryStore } from './categories.ts'
import { createCompletedMonthStore } from './completedMonths.ts'
import { createIncomeStore } from './income.ts'
import { loadConfig } from './config.ts'
import { createDatabase } from './db.ts'
import { createPlanStore } from './plan.ts'
import { createSharingStore } from './sharing.ts'
import { createSummaryStore } from './summary.ts'
import { createTransactionStore } from './transactions.ts'
import { createFindOrCreateUser } from './users.ts'

const config = loadConfig()
const db = createDatabase(config.databaseUrl)

const app = createApp(config, {
  checkDatabase: async () => {
    try {
      await db.$queryRaw`SELECT 1`
      return true
    } catch {
      return false
    }
  },
  verifyToken: createFirebaseTokenVerifier(config.firebaseProjectId),
  findOrCreateUser: createFindOrCreateUser(db),
  categories: createCategoryStore(db),
  transactions: createTransactionStore(db),
  income: createIncomeStore(db),
  accounts: createAccountStore(db),
  summary: createSummaryStore(db),
  backup: createBackupStore(db),
  plan: createPlanStore(db),
  sharing: createSharingStore(db),
  completedMonths: createCompletedMonthStore(db),
})

app.listen(config.port, () => {
  console.log(`Budget+ API listening on http://localhost:${config.port}`)
})
