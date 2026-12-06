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
export const PUBLIC_URL = publicUrl()

/*
  A PUBLIC_URL pinned to a PRIVATE address this machine no longer has is a
  dead link in every QR code and WhatsApp share — the customer's phone opens
  nothing. That is what happened when the network handed this PC a new address
  (192.168.1.34 → 10.243.108.174, Nov 2026): every PDF link failed. A pinned
  private address (also as x.x.x.x.nip.io) is now checked against this
  machine's own; if it is not one of them, the current LAN address is used and
  the log says so. A public domain is always trusted as written.
*/
function publicUrl(): string {
  const set = process.env.PUBLIC_URL?.replace(/\/$/, '')
  const fallback = viaHostname(`http://${lanAddress()}:${PORT}`)
  if (!set) return fallback
  let host = ''
  try { host = new URL(set).hostname } catch { return fallback }
  const ip = /^(\d+\.\d+\.\d+\.\d+)(\.nip\.io)?$/.exec(host)?.[1]
  const isPrivate = Boolean(ip && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip))
  if (!isPrivate) return viaHostname(set)
  const mine = Object.values(networkInterfaces()).flat().filter((n) => n?.family === 'IPv4').map((n) => n!.address)
  if (mine.includes(ip!)) return viaHostname(set)
  const fixed = set.replace(host, host.endsWith('.nip.io') ? `${lanAddress()}.nip.io` : lanAddress())
  console.warn(`  config   : PUBLIC_URL ${set} is not this machine any more (it has ${mine.join(', ')}); share links use ${fixed}.` +
    ' A customer outside this Wi-Fi still cannot open a LAN link — set PUBLIC_URL to a public https address for that.')
  return viaHostname(fixed)
}

/*
  WHATSAPP AND A BARE IP. Pasted into WhatsApp, `http://10.133.22.62:4000/s/abc`
  becomes tappable for the IP alone — the port and the path are left as plain
  text, so the customer opens nothing useful. A HOSTNAME is linked whole, so a
  link whose host is a bare IPv4 address is written as `10.133.22.62.nip.io`
  (nip.io resolves that name straight back to the address; the phone needs
  ordinary internet DNS). A real domain, localhost and loopback are left alone.
*/
function viaHostname(url: string): string {
  try {
    const u = new URL(url)
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.startsWith('127.')) return url
    u.hostname = `${u.hostname}.nip.io`
    return u.toString().replace(/\/$/, '')
  } catch {
    return url
  }
}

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
