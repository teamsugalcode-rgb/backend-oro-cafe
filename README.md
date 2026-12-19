# ORO Cafe Kitchen: Backend (API)

NestJS + Prisma API for the ORO Cafe Kitchen POS, barista queue, inventory and customer ordering. Data is stored in PostgreSQL on Supabase.

- API base URL: `http://localhost:4000/api`
- Interactive API docs (Swagger): `http://localhost:4000/api/docs`
- Health check: `http://localhost:4000/api/health`

## Default admin account

The seed step (below) creates this account:

| Field | Value |
|---|---|
| Email | `admin@jojocoffee.local` |
| Username | `admin` |
| Password | `Admin@12345` |

You can log in with either the email or the username. **Change the password after your first login** (user menu → Change password). To use different credentials, set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in `.env` *before* running the seed. Running the seed again never resets an existing admin's password.

## Requirements

- Node.js 20 or newer (`node -v`)
- npm 10 or newer
- A PostgreSQL database: the Supabase project `jojo-coffee-shop`, or a local Postgres or Docker container

## Installation

```bash
cd backend-oro-cafe
npm install
```

`npm install` also runs `prisma generate`, which builds the database client.

### 1. Create the `.env` file

```bash
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead.

Then fill in `.env`:

| Variable | What to put |
|---|---|
| `DATABASE_URL` | Supabase **Transaction pooler** URL (port **6543**), ending in `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | Supabase **Session pooler** URL (port **5432**) |
| `PORT` | `4000` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two different long random strings. Generate each with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN` | Keep `15m` and `7d` |
| `CORS_ORIGINS` | The frontend address: `http://localhost:3000` locally. Separate several with commas. |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Optional, to override the default admin |

**Where to find the Supabase URLs:** open the project in the Supabase dashboard → **Connect** (top bar) → **ORMs** → **Prisma**. Copy both lines, replace `[YOUR-PASSWORD]` with the database password (no square brackets), and add `&connection_limit=1` to the end of `DATABASE_URL`. If the password contains `@ # / ? %`, URL-encode it (`@` → `%40`, `#` → `%23`).

> `.env` contains the database password. It is gitignored; never commit it or paste it into chat or tickets.

### 2. Create the tables

```bash
npm run prisma:push
```

### 3. Load the starting data

```bash
npm run prisma:seed
```

This creates the roles (Admin, Manager, Cashier, Barista), the admin account, shop settings, and a sample menu with recipes, options and stock items. It is safe to run more than once.

## Running

| Command | Use |
|---|---|
| `npm run start:dev` | Development, with auto-restart on file changes |
| `npm run build` then `npm run start:prod` | Production build (`node dist/main`) |

When you see `ORO Cafe Kitchen backend running on port 4000`, the API is ready. Check it with:

```bash
curl http://localhost:4000/api/health
# {"status":"ok"}
```

Then start the frontend (see `fronted-oro-cafe/README.md`).

## Other scripts

| Command | What it does |
|---|---|
| `npm run prisma:studio` | Opens a browser view of the database tables |
| `npm run prisma:generate` | Rebuilds the Prisma client after editing `prisma/schema.prisma` |
| `npm run lint` / `npm run format` | ESLint / Prettier |

**Changing the database schema:** edit `prisma/schema.prisma`, then run `npm run prisma:push`. There are no SQL files to run by hand: Prisma creates the tables. Render runs `prisma db push` on each deploy.

## Database notes (Supabase)

- **Which URL is used when:** the running app uses `DATABASE_URL` (transaction pooler, port 6543). `prisma db push` uses `DIRECT_URL` (session pooler, port 5432).
- **URL format:** `postgresql://postgres.<PROJECT_REF>:<PASSWORD>@<POOLER_HOST>:<PORT>/postgres`. `<PROJECT_REF>` is the id in your project URL (`https://supabase.com/dashboard/project/<PROJECT_REF>`).
- **Access:** table data is read and written through Prisma only. The browser never connects to the database directly, so Row Level Security policies are not needed. Leave the Supabase anon key unused and unpublished. Supabase Storage is used only for image uploads, through the backend.
- **Backups:** Supabase takes daily backups on paid plans. On the free plan, export regularly with `pg_dump "$DIRECT_URL" > backup.sql`.

## Project structure

```
prisma/
  schema.prisma     Database model
  seed.ts           Roles, admin user, sample menu and stock
src/
  auth/             Login, refresh tokens, change password
  users/ roles/     Staff accounts and permissions
  menu/             Categories, menu items, recipes, costing
  modifiers/        Options (size, milk, add-ons) and their stock rules
  orders/           Orders, pricing/discounts, payments, bar status, voids
  stock-items/      Inventory and the stock ledger (receive, waste, adjust)
  stock-counts/     Daily / full stock counts
  public/           No-login endpoints for kiosk, table QR and the TV board
  reports/ dashboard/  Sales, profit and inventory reports
  settings/ audit-log/ Shop settings and audit trail
```

Business rules (stock deduction, pricing, Senior/PWD discounts) are described in `docs/ARCHITECTURE.md` at the repository root.

## Troubleshooting

| Problem | Fix |
|---|---|
| `P1000: Authentication failed` | Wrong password in the URL, or `[YOUR-PASSWORD]` / brackets still present. Special characters must be URL-encoded. |
| `P1001: Can't reach database server` | Check your internet connection, and that you used the **pooler** host (`...pooler.supabase.com`), not `db.xxxx.supabase.co`. Free Supabase projects pause after a week of inactivity: open the dashboard and click **Restore**. |
| `prepared statement "s0" already exists` | `DATABASE_URL` is missing `?pgbouncer=true`. |
| `EADDRINUSE: port 4000` | Another backend is already running. Stop it, or change `PORT` (and the frontend's `NEXT_PUBLIC_API_URL`). |
| Frontend shows CORS errors | Add the frontend's exact address to `CORS_ORIGINS` and restart the backend. |
