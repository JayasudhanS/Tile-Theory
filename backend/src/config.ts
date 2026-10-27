import { networkInterfaces } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { corsAllowList, parseTrustProxy } from './security.js'

/*
  One place for everything environment-dependent, so deploying means setting
  variables rather than editing code.
*/

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(here, '..')

/*
  Load backend/.env, BEFORE anything below reads process.env.

  Nothing was loading it. `.env.example` had been telling people to copy it to
  `.env` since the beginning, and the file was then ignored entirely — so
  setting R2 credentials, restarting, and finding the app still on local disk
  had no visible cause anywhere.

  process.loadEnvFile is built into Node (20.6+), so this needs no dependency.
  A real environment variable always WINS over the file: a value exported by
  the shell, a container or the test runner is deliberate and specific, whereas
  .env is a convenience for a developer's machine.
*/
const envBefore = { ...process.env }
try {
  process.loadEnvFile(join(ROOT, '.env'))

  /* loadEnvFile overwrites, so put back anything the environment already had. */
  for (const [key, value] of Object.entries(envBefore)) {
    if (value !== undefined) process.env[key] = value
  }
} catch {
  /* No .env is the normal case in development and in CI. */
}

export const PORT = Number(process.env.PORT ?? 4000)

/*
  The client scans a QR with their own PHONE, so the URL inside it must be
  reachable from another device — localhost would be useless. In development we
  detect the LAN address; in production PUBLIC_URL is the deployed origin.
*/
export const PUBLIC_URL =
  process.env.PUBLIC_URL?.replace(/\/$/, '') ?? `http://${lanAddress()}:${PORT}`

/*
  Where the iPad APP is served from — which is not always where this API is.

  PUBLIC_URL is right for QR codes, because `/s/:id` is genuinely a route on
  this server. It is wrong for an invitation or password-reset link: those point
  at `/#/setup` and `/#/reset`, which are FRONTEND routes. In development the app
  runs on 5173 while this API is on 4000, so building those links from PUBLIC_URL
  sends the recipient to a 404 on the backend — a link that looks issued, arrives
  correctly, and cannot possibly work.

  In production, where this server also serves the built app, the two are the
  same origin and the default is correct. APP_URL exists for every other case.
*/
export const APP_URL =
  process.env.APP_URL?.replace(/\/$/, '')
  ?? (process.env.NODE_ENV === 'production' ? PUBLIC_URL : `http://${lanAddress()}:5173`)

/*
  SQLite by way of libsql: a local file today, and the same driver speaks to a
  hosted Turso database by changing this one URL. No code changes either way.
*/
export const DATABASE_URL = process.env.DATABASE_URL ?? `file:${join(ROOT, '.data', 'hybrid.db')}`
export const DATABASE_AUTH_TOKEN = process.env.DATABASE_AUTH_TOKEN

/* Where uploaded assets live until object storage is wired up. */
export const ASSETS_DIR = process.env.ASSETS_DIR ?? join(ROOT, 'assets')

export const IS_PROD = process.env.NODE_ENV === 'production'

/*
  Which browser origins may call this API (see security.ts) and how many
  reverse proxies stand in front of it. Both are read here, once, so the
  server and the tests agree on what the environment said.
*/
export const CORS_ALLOW = corsAllowList({
  corsOrigins: process.env.CORS_ORIGINS,
  isProd: IS_PROD,
  appUrl: APP_URL,
  publicUrl: PUBLIC_URL,
})
export const TRUST_PROXY = parseTrustProxy(process.env.TRUST_PROXY)

function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address
    }
  }
  return 'localhost'
}

/*
  iMeta: an externally hosted 360° showroom tour.

  The reference app does exactly this — its immersive module is a web tour on a
  CDN, opened in an in-app browser (the URL bar reads 360livedisplay.b-cdn.net
  at video 1:02). So Tile Theory supports the same shape: set this and iMeta shows
  that tour; leave it unset and iMeta walks the panoramas uploaded here.

  Operator-controlled by design. It is embedded in an iframe, so it must be a
  URL you trust and it must be https, or the browser will refuse to frame it
  inside a secure page.
*/
export const META_TOUR_URL = process.env.META_TOUR_URL?.trim() || null
