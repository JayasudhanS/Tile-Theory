# Deploying Tile Theory

This is the guide for a **future** deployment. Nothing described here has been
deployed: every command below was run only against a throwaway database and a
local port, and anything that needs a real server, a real domain or a paid
service is marked **not verified** so nobody mistakes a template for a tested
procedure.

Contents: [What runs where](#what-runs-where) · [Requirements](#requirements) ·
[Configuration](#configuration) · [Build](#build) · [Database](#database) ·
[Running it](#running-it) · [Reverse proxy](#reverse-proxy) ·
[Backups and restore](#backups-and-restore) · [Fonts](#fonts) ·
[Image generation](#image-generation-and-enhancement) ·
[Before you open it to clients](#before-you-open-it-to-clients) ·
[After deploying: what to test](#after-deploying-what-to-test) ·
[Updating and rolling back](#updating-and-rolling-back)

## What runs where

Two pieces, and nothing else is required:

| Piece | What it is | Where it lives |
|---|---|---|
| **Backend** | Node process: the API, the client's share page (`/s/…`), PDF and QR, uploaded-file serving (`/assets/…`) | one process, port 4000 by default |
| **Frontend** | The web app as static files (`frontend/dist`) | any static file host |

State is a **database** (SQLite file, or hosted Turso) and **uploaded files**
(local disk, or a Cloudflare R2 bucket).

The simplest arrangement — and the one the frontend's production default
assumes — is **one origin behind one reverse proxy**: the proxy serves the
static app and forwards `/api`, `/assets` and `/s` to the backend. Then there is
no CORS to configure and `VITE_API_BASE` is not needed. If the API must be on a
different origin, see [Split origins](#split-origins).

> No Dockerfile, compose file or provider-specific config is included: the
> hosting platform has not been chosen, and nothing here depends on one.

## Requirements

- **Node.js 22** (tested with 22.19). `npm ci` needs network access to the npm registry.
- Disk for the database, plus uploads if you use local storage.
- An HTTPS public address for the backend (`PUBLIC_URL`) — the QR code points at it.
- Optional services, each with its own cost (see `API-SERVICES-AND-COSTS.md`):
  OpenAI or Gemini key (AI mockups and 360° rooms), Resend (emailing invitations),
  Cloudflare R2 (file storage).
- **Not required:** a GPU. Real-ESRGAN (the AI upscaler) needs a Vulkan GPU and
  is not installed on a typical VPS. Without it every picture is still enhanced
  with a plain sharpening step, and nothing fails — see
  [Image generation](#image-generation-and-enhancement).

## Configuration

Every setting is an environment variable (or a line in `backend/.env`, which is
gitignored; a real environment variable always wins over the file). The full,
commented list is in [`backend/.env.example`](backend/.env.example). The ones
that matter for production:

| Variable | Required? | What it does |
|---|---|---|
| `NODE_ENV=production` | yes (`npm run start:prod` sets it) | Turns on the production checks below, restricts CORS, sends HSTS |
| `PUBLIC_URL` | **yes** | Public `https://` origin of the backend. The QR code embeds it. |
| `TRUST_PROXY` | **yes, behind a proxy** | Number of proxies in front (`1` for one). Without it every visitor looks like the proxy, so login rate limits are shared by everyone. |
| `DATABASE_URL` | recommended | `file:/var/lib/tile-theory/hybrid.db` or `libsql://…` (Turso). Default is `backend/.data/hybrid.db`. |
| `DATABASE_AUTH_TOKEN` | Turso only | |
| `STORAGE_DRIVER` | recommended `r2` | `local` keeps uploads on this machine's disk (`ASSETS_DIR`). `r2` also needs `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (+ `R2_PUBLIC_URL` for a CDN). |
| `APP_URL` | if the app is on another origin | Where invitation/reset links point. Defaults to `PUBLIC_URL`. |
| `CORS_ORIGINS` | split origins only | Comma-separated browser origins allowed to call the API. |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | for AI features | Server-side only; never sent to the browser. Model and quality: `IMAGE_AI_*`. |
| `RESEND_API_KEY`, `MAIL_FROM` | for emailed links | Without them, links are shown to the admin to pass on by hand. |
| `ALLOW_INSECURE_HTTP` | LAN-only showrooms | Lets `PUBLIC_URL` be `http` or a private address. Never on the internet. |

**The server refuses to start in production** (and prints why) if `PUBLIC_URL`
is missing, is `localhost`, is a private-network address, or is plain `http` —
because the alternative is a QR code that no client's phone can open. It prints
warnings (and starts) for choices that are legitimate on some deployments:
local-disk storage, no `TRUST_PROXY`, no email provider, no image-generation key.
*Verified:* each of these refusals and warnings was exercised against the
compiled server.

Secrets belong in the environment or `backend/.env` only. Everything starting
`VITE_` is compiled into the public JavaScript — never put a secret there.
*Verified:* the built frontend contains no key-shaped strings and none of the
server's variable names beyond one help message.

## Build

```bash
# backend — a full install (not --omit=dev): migrate, backup and create-admin run through tsx
cd backend
npm ci
npm run build            # compiles to backend/dist

# frontend — the catalogue snapshot first (see below), then the build
cd ../frontend
npm ci
npm run build            # → frontend/dist  (its files are under /static, never /assets)
```

**Regenerate the offline catalogue snapshot from the production database
before building the frontend.** The app boots from `frontend/src/data/catalogue.snapshot.json`
and refreshes from the API; the committed one is old (it predates the current
sample catalogue) and would be what a user sees if the API were unreachable.

```bash
cd backend && DATABASE_URL=<production url> npm run sync:catalogue
```

If the API is on another origin, set `VITE_API_BASE=https://api.example.com`
**when building** (it is compiled in, not read at runtime).

*Verified:* `npm run build` for both; the production frontend served through a
stand-in proxy talked to a production-mode backend with no `VITE_API_BASE` set.

## Database

A **new** database gets its tables from the versioned SQL files in
`backend/drizzle/`:

```bash
cd backend
npm run db:migrate                          # creates / updates the tables; safe to repeat
npm run auth:create-admin -- you@example.com   # the first administrator (prints a generated password once)
```

- `db:seed` loads a **sample catalogue** (about 230 demo tiles, brochures and
  videos). Use it for a demo, not for a real showroom; import real products
  instead.
- A database built earlier with `db:push` (development databases) already has
  its tables; `db:migrate` stops and says so, rather than guess. Keep using
  `db:push` for those, after a backup.
- **Changing the schema:** edit `backend/src/db/schema.ts` → `npm run db:generate`
  (writes the next numbered `.sql` file) → read it for `DROP` statements → commit
  it → `npm run db:migrate` on each environment. A test
  (`backend/tests/migrations.test.ts`) fails if the schema and the migration
  files disagree, so a forgotten migration cannot reach production unnoticed.
- Foreign keys are enforced (`PRAGMA foreign_keys = ON`).

*Verified:* migrating an empty database creates all 20 tables; repeating it
changes nothing; the server on a database with no tables refuses to start and
says to run `db:migrate`; the integrity of the development database was checked
on a copy (integrity, foreign keys, orphaned relationships — all clean).
*Not verified:* migrating a hosted Turso database.

## Running it

```bash
cd backend
npm run start:prod        # node dist/server.js, with NODE_ENV=production
```

Run it under a process manager that restarts it, so a crash or a reboot does not
leave the showroom down. **Template — not run in this audit:**

```ini
# /etc/systemd/system/tile-theory.service
[Unit]
Description=Tile Theory backend
After=network.target

[Service]
WorkingDirectory=/srv/tile-theory/backend
EnvironmentFile=/srv/tile-theory/backend/.env
ExecStart=/usr/bin/node scripts/start-prod.mjs
Restart=always
RestartSec=3
# The server finishes open requests on SIGTERM for up to 15 s; allow it.
TimeoutStopSec=20
User=tiletheory

[Install]
WantedBy=multi-user.target
```

- **Health check:** `GET /api/health` → `200 {"ok":true}` when the server is up
  and its database answers, `503` when the database cannot be reached. It tells
  an anonymous caller nothing else (an Admin sees counts and the public address).
- **Stopping:** `SIGTERM`/`SIGINT` finishes requests already running (a PDF half
  way out to a phone), then exits 0; after 15 s it leaves regardless. A 360° room
  that was being drawn is marked to try again on the next start.
- **Logs:** to stdout/stderr. Failed requests (status ≥ 400 or slower than
  500 ms) are one line each; query values such as `token=` and `password=` are
  redacted. Passwords, tokens and hashes are never logged.

*Verified:* the compiled server started in production mode against a throwaway
database; a PDF still rendering when a shutdown arrived completed, and the
process then exited 0 and closed its port. (On Windows a real `SIGTERM` cannot be
sent to Node, so the signal was raised inside the process — the handler is the
same one a process manager's signal runs.) *Not verified:* running under systemd.

## Reverse proxy

**Template — not run in this audit** (no proxy was installed and nothing was
deployed). A single Caddy site that serves the app and forwards the rest:

```caddyfile
showroom.example.com {
    encode zstd gzip

    # The backend: API, uploaded files, the client's share page and PDF
    @backend path /api/* /assets/* /s/*
    handle @backend {
        reverse_proxy 127.0.0.1:4000
    }

    # The app. Hashed files under /static never change, so cache them hard.
    handle {
        root * /srv/tile-theory/frontend/dist
        @static path /static/*
        header @static Cache-Control "public, max-age=31536000, immutable"
        try_files {path} /index.html
        file_server
    }
}
```

and `PUBLIC_URL=https://showroom.example.com`, `TRUST_PROXY=1`. Caddy obtains
HTTPS certificates itself; nginx or a cloud load balancer work the same way as
long as `/api`, `/assets` and `/s` reach the backend, everything else gets
`index.html`, responses are compressed (the JavaScript is 580 KB raw), and the
proxy sets `X-Forwarded-For` (which `TRUST_PROXY=1` then trusts).

*Verified instead:* a small stand-in that does the same routing (static files +
forwarding those three prefixes) served the production build, with a production
backend behind it, through the whole app.

### Split origins

If the app and API are on different origins: build the frontend with
`VITE_API_BASE=https://api.example.com`, and start the backend with
`CORS_ORIGINS=https://showroom.example.com` and `APP_URL=https://showroom.example.com`.
*Verified:* with a configured origin the API answers it and answers no other
website, including the pre-flight.

### Headers the proxy should add (recommended, not verified)

The backend sets `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`
and (on HTTPS) `Strict-Transport-Security` itself. It does **not** set a
`Content-Security-Policy`: the app is served by the proxy, so its policy belongs
there, and one must be tested against the three.js viewer and the PDF viewer
(which use workers and blob URLs) before it is switched on. Until it is, the
sign-in token (kept in the browser's `localStorage`) is only as safe as the
app's freedom from script injection — which is why the share page escapes every
field it prints (tested) and the app renders no user HTML.

## Backups and restore

Two things hold the showroom's work, and they are backed up separately.

**1. The database**

```bash
cd backend
npm run db:backup                         # → backend/.data/backups/tile-theory-<time>.db
npm run db:backup -- /mnt/backup/x.db     # → exactly there
```

It takes a consistent snapshot while the server keeps running (`VACUUM INTO`),
opens the copy and runs an integrity check before saying it is done, and refuses
to overwrite an existing file. Schedule it (cron or a systemd timer), and copy the
result **off the machine**: a backup on the same disk dies with it. For Turso, use
Turso's own backups.

**Restore:** stop the server, put the backup file where `DATABASE_URL` points
(remove any `-wal`/`-shm` files next to the old one), start the server.

**2. The uploaded files** (tile photos, panoramas, brochures, videos, mockups)

- `STORAGE_DRIVER=local`: back up the folder `ASSETS_DIR` (default `backend/assets/uploads`).
- `STORAGE_DRIVER=r2`: they are in the bucket; turn on its versioning or replicate it.

The database and the files refer to each other, so restore both from the same
moment.

*Verified:* a backup of a database was written, checked, refused when asked to
overwrite, and then a production server was started **on the backup file** and
signed in with the account from the original — all products and accounts present.
*Not verified:* restoring uploaded files, R2 versioning, scheduled backups.

## Fonts

Share boards and PDFs are drawn in **Montserrat**. It is not in the repository
(a font is a licensed file). Put `Montserrat-Medium.ttf` and `Montserrat-Bold.ttf`
(or the Fontsource `.woff` equivalents) in `backend/assets/fonts/`.

Without them the server uses a system font if it finds one — and **on a bare
Linux server it may find none**, in which case the lettering on share-board
pictures would be missing. Either add the brand fonts or install a common font
package on the server (for example `fonts-dejavu-core` or `fonts-liberation`).
The server prints which typeface it is using on every start:

```
typeface  : Segoe UI (a system font) — add Montserrat to backend/assets/fonts for the brand face
```

## Image generation and enhancement

Unchanged by this work and configured only through the environment: the GPT image
model and quality (`IMAGE_AI_PROVIDER`, `IMAGE_AI_MODEL`, `IMAGE_AI_QUALITY`,
`IMAGE_AI_MEGAPIXELS`, the `_SHOWROOM` variants for 360° rooms). The keys stay on
the server; the browser only learns whether AI is configured, and which model.

Every generated picture is enhanced by the open-source pipeline in
`backend/src/ai/enhance.ts`: **Real-ESRGAN** when its binary is present (needs a
Vulkan GPU; set `REALESRGAN_BIN` or put it in `backend/.data/tools/realesrgan/`),
otherwise a Lanczos upscale with an unsharp mask. A server without a GPU uses the
second, and the app says which was used.

**A live generation was not run during this audit** (it costs money), so the
OpenAI/Gemini connection is verified only by the test suite's stubbed responses
(request shape, timeouts, error mapping, fall-back). The first real generation
after deployment is the real test.

## The AI usage dashboard (a separate deployment)

`usage-dashboard/` is a single static page, hosted on its own (any static
host), that shows how many images the AI has generated — total, this year,
month, week and today — with mockups and 360° views counted together. It has
no login, server code, database or keys; it reads counts only from this
server at `GET /api/public/generations`. See `usage-dashboard/README.md`.

On this server, set `USAGE_DASHBOARD_ORIGIN` to the dashboard's address so
only it may read the counts from a browser. The counts start from the day
this was deployed: generations before 13 November 2026 were not recorded.

## Before you open it to clients

- [ ] Remove or replace test data: test tiles, test accounts, sample brochures and
      videos that say "NO PDF"/"NO VIDEO". (`db:seed` loads a **demo** catalogue.)
- [ ] `PUBLIC_URL` is the real `https://` address; `TRUST_PROXY` is set; the server started with no refusal.
- [ ] Brand fonts are installed ([Fonts](#fonts)), or you have seen the boot line name a system font you accept.
- [ ] A backup was taken **and restored once** somewhere else.
- [ ] Photography: Admin → Overview shows how many tiles still have none.
- [ ] Regenerated the catalogue snapshot ([Build](#build)).
- [ ] Decided about the Google Fonts request the app makes (below).

## After deploying: what to test

Things only a real deployment can show:

1. Open the site on a phone **over mobile data** (not your Wi-Fi), sign in, open the portfolio.
2. Make a share, scan its QR code with a second phone: the page opens, the PDF downloads.
3. Open `https://<site>/api/health` → `{"ok":true}`; open `http://<site>` → redirects to https.
4. Upload a tile photo; confirm it appears on a second device (proves storage and the `/assets` route through the proxy).
5. Make one AI mockup (first real image-generation call and its cost) and, if you use it, one 360° room.
6. Send one invitation email (first real email).
7. Stop the service while a PDF is downloading, and confirm it finishes; kill the process and confirm the manager restarts it.
8. Look at the response headers (`curl -I`) for HSTS and the proxy's own.

## Known limits (read these)

- **Google Fonts.** `frontend/index.html` loads Cormorant Garamond, Inter and
  Newsreader from `fonts.googleapis.com`. Every visitor's browser contacts Google
  (a privacy question in some jurisdictions), and with no internet the app falls
  back to system fonts. To remove it, self-host the three families (all open
  licence) and delete the `<link>` tags.
- **One backend process.** Login and share rate limits are counted in memory. Run
  one instance; with several, each counts separately.
- **Passwords** use scrypt with a random salt and constant-time comparison.
  Its cost setting (N = 16384) is the Node default, below current first-choice
  guidance (N = 2¹⁷); raising it needs a `maxmem` setting and re-hashing at
  login, and is recommended before storing many accounts.
- **Sign-in is a username and a password.** No two-factor step. An Admin sets a
  forgotten password. Attempts are rate limited (8 per username and 30 per
  address in 15 minutes) but accounts are not locked. (Invitation/reset-link
  endpoints and email templates remain in the code for a future email flow;
  nothing issues such links today. Their redemption endpoints are rate limited
  and the tokens are 256 random bits.)
- **Dependency advisories** (`npm audit`, at the time of writing):
  - Production dependencies of **both** packages: **none**. Fixed during this
    audit: `express`'s `proxy-addr` (critical) and `body-parser`/`qs`, `sharp`
    (image libraries), `drizzle-orm` (SQL-identifier injection — it was not
    reachable, the app builds no SQL from request-supplied names, but is now
    patched), `zod`, `react-router-dom`.
  - Development tooling only, no fix available without a downgrade or a major
    upgrade: `vite`/`esbuild` (the dev server) and `drizzle-kit`'s bundled
    loader. They affect `npm run dev` and the schema commands, never the built
    site or the running server. Do not expose a dev server to an untrusted network.
- **The image-generation request pipeline, the model and the enhancer were not
  touched**, and no live generation was run (see above).
- **The client's page and the PDFs are in English only.**

## Updating and rolling back

```bash
git pull                                  # (or however you receive a new version)
cd backend && npm ci && npm run build
npm run db:backup                         # always, before migrating
npm run db:migrate
cd ../frontend && npm ci && npm run build
# restart the backend service; the proxy serves the new frontend/dist at once
```

To roll back: stop the service, restore the database backup taken just before,
check out the previous version, rebuild, start. Migrations are forward-only, so
**the backup is the rollback** — which is why it is taken first.
