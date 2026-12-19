# Budget+

A personal budgeting web app that treats **bills** and **expenses** differently.

- **Bills** (rent, electric) are compared to an estimate and always shown neutrally.
- **Expenses** (groceries, gas) have a spending limit and show green when under, red when over.
- **Bills that aren't monthly** (car insurance) are saved for a little each month, so they never
  catch you off guard.
- **Plan** looks beyond one month: a paycheck calculator that compares "what if" salaries, net
  worth over time (including a home or loans you type in), a sandbox forecast for "can I afford this today?", and goals for buckets and
  net worth.

Built with React, Express, PostgreSQL, and Firebase sign-in by Justin King.

## Development setup

You'll need **Node.js 24.15+** and **PostgreSQL**.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your settings files and fill them in:

   ```bash
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env.local
   ```

   - `backend/.env`: your PostgreSQL password and the Firebase project ID
   - `frontend/.env.local`: the Firebase web app settings (ask a teammate)

3. Create the database:

   ```bash
   npm run db:migrate -w backend
   ```

4. Start the app:

   ```bash
   npm run dev
   ```

   Open http://localhost:5173.

Run `npm test` to run all tests.

## Hosting on this PC

The live copy runs on this Windows PC and is reached at **https://budget.kingjustin.dev**
through a free [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/).
The tunnel connects out to Cloudflare, so no router ports are opened, Cloudflare provides
HTTPS, and the home IP address stays hidden. It costs nothing, but **the site is only up while
this PC is on**: keep it set to never sleep (Settings → System → Power).

How it fits together:

- One Node process serves both the app and the API on port **4100**. Setting `FRONTEND_DIR`
  is what makes the API serve the built frontend. Development keeps using ports 4000 and
  5173, so `npm run dev` and the live copy can run at the same time.
- The live copy has its own database, `budget_plus_production`, kept apart from
  development's `budget_plus`. Its settings are in `backend/.env.production`, which is
  git-ignored. Start from `backend/.env.production.example`.
- A scheduled task starts the server when Windows starts, even before anyone signs in, and
  restarts it if it crashes. Its output goes to `logs\server.log`.
- The `cloudflared` Windows service forwards `budget.kingjustin.dev` to `localhost:4100`.

### First-time setup

1. **Live settings.** Copy `backend\.env.production.example` to `backend\.env.production`.
   Fill in the PostgreSQL password and the Firebase project ID, the same values as in
   `backend\.env`.

2. **Live database.** Create it with your current data copied in (run from
   `C:\Program Files\PostgreSQL\18\bin`, or add that folder to `PATH`):

   ```powershell
   createdb -U postgres budget_plus_production
   pg_dump -U postgres -Fc -f budget_plus.dump budget_plus
   pg_restore -U postgres -d budget_plus_production --no-owner budget_plus.dump
   ```

   To start empty instead, skip the dump and restore; `npm run release` creates the tables.
   Then move data across in the app: **Settings → Export data** on the dev copy, and
   **Settings → Import a backup** on the live copy.

3. **Build and migrate:** `npm run release`. This builds the frontend and backend, then runs
   `prisma migrate deploy` against the live database.

4. **Start it at boot.** In an **administrator** PowerShell window, in the repo folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\windows\install-task.ps1
   ```

   Check it with `Invoke-RestMethod http://localhost:4100/api/health`.

5. **Cloudflare Tunnel.** In the [Cloudflare dashboard](https://dash.cloudflare.com), open
   **Zero Trust → Networks → Tunnels** and choose **Create a tunnel**:
   - Type **Cloudflared**, and name it `budget-plus`.
   - For the environment pick **Windows**. Copy the `cloudflared.exe service install …`
     command and run it in an administrator PowerShell window. The token in that command is
     a secret: don't commit it or share it. `cloudflared` is already installed on this PC; if
     it isn't, run `winget install Cloudflare.cloudflared` first.
   - Add a public hostname (Cloudflare may call it a published application route): subdomain
     `budget`, domain `kingjustin.dev`, service type **HTTP**, URL `localhost:4100`. Cloudflare
     creates the DNS record for you.

6. **Firebase.** Google sign-in only works on domains Firebase knows about. In the
   [Firebase console](https://console.firebase.google.com), open the Budget+ project, go to
   **Authentication → Settings → Authorized domains**, choose **Add domain**, and enter
   `budget.kingjustin.dev`.

7. Open https://budget.kingjustin.dev, sign in with Google, and use **☰ → Share budget** to
   invite someone by the email address of their Google account. They sign in at the same
   address and accept the invitation.

### Putting changes live

`npm run dev` never touches the live copy. When the code in this folder is ready, run this in a
PowerShell window opened with **Run as administrator**, in the repo folder:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1
```

This runs `npm install` and `npm run release`, restarts the scheduled task, and waits for
the health check to answer. It deploys this folder exactly as it is, uncommitted changes
included. If the build or a migration fails, the old version keeps running. If Windows won't let
it stop the running server (in a window that isn't an administrator one), it stops and says so
rather than leaving the old version answering.

### Backups

The live data exists only on this PC. Back it up now and then, ideally to another drive or
cloud storage:

```powershell
pg_dump -U postgres -Fc -f "budget_plus_production-$(Get-Date -Format yyyy-MM-dd).dump" budget_plus_production
```

**Settings → Export data** in the app also works.
