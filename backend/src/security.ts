import type { RequestHandler } from 'express'
import type { CorsOptions } from 'cors'

/*
  TRANSPORT-LEVEL SECURITY: response headers, which origins a browser may call
  this API from, and how a reverse proxy is trusted.

  Everything here is a pure function of its arguments so it can be tested
  without starting a server; server.ts wires it to the real configuration.
*/

/* ------------------------------------------------------------- headers */

/*
  Headers that cost nothing and close real doors:

    nosniff           a file served as a picture is never reinterpreted as a script
    Referrer-Policy   a share link opened from a page does not tell the next site
                      which share it came from
    X-Frame-Options   the share page and PDFs cannot be framed by another site
    HSTS              (HTTPS deployments only) browsers stop trying plain http

  A Content-Security-Policy is deliberately NOT set here: the pages this server
  produces are a few static documents, while the app itself is served by
  whatever hosts the frontend build, and that host is where its policy belongs.
*/
export function securityHeaders(opts: { hsts: boolean }): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    if (opts.hsts) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains')
    next()
  }
}

/* Sign-in responses carry tokens: no cache, shared or private, may keep them. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
}

/* ---------------------------------------------------------------- CORS */

/** "https://app.example.com/some/path" → "https://app.example.com"; null if it is not a URL. */
export function originOf(url: string | undefined | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null
  } catch {
    return null
  }
}

/*
  WHICH BROWSER ORIGINS MAY CALL THIS API.

  The API authenticates with a bearer token, not cookies, so a foreign page
  cannot ride a signed-in session — but there is still no reason for any other
  site to read these responses, so production answers only the origins it is
  told about:

    CORS_ORIGINS   a comma-separated list, when set, wins outright
    otherwise      APP_URL and PUBLIC_URL (the same origin when this server
                   sits behind one proxy, in which case CORS never applies)

  Development stays open ('*'): the app is opened from an iPad on the LAN, and
  its address changes with whichever Wi-Fi it is on.
*/
export function corsAllowList(env: {
  corsOrigins?: string | undefined
  isProd: boolean
  appUrl: string
  publicUrl: string
}): string[] | '*' {
  const listed = (env.corsOrigins ?? '')
    .split(',')
    .map((s) => originOf(s.trim()))
    .filter((o): o is string => Boolean(o))
  if (listed.length > 0) return [...new Set(listed)]
  if (!env.isProd) return '*'
  return [...new Set([originOf(env.appUrl), originOf(env.publicUrl)].filter((o): o is string => Boolean(o)))]
}

export function corsOptions(allow: string[] | '*'): CorsOptions {
  if (allow === '*') return { maxAge: 600 }
  return {
    /* No Origin header means same-origin or a non-browser caller (curl, a
       monitor): not a cross-site read, so it is let through. */
    origin: (origin, cb) => cb(null, !origin || allow.includes(origin)),
    maxAge: 600,
  }
}

/* --------------------------------------------------------- reverse proxy */

/*
  TRUST_PROXY, for Express's `trust proxy`:

    unset / 0 / false   trust nothing: req.ip is the socket's peer (right when
                        this server faces the network directly)
    1, 2, …             that many proxy hops in front of this server (right for
                        one Caddy/nginx: 1)
    "loopback", a CIDR  those proxies

  Without this behind a proxy, every visitor shares the proxy's address — and so
  one shared login-attempt and one shared share-link allowance. "true" is
  accepted but trusts every hop, which lets any client forge its own address.
*/
export function parseTrustProxy(raw: string | undefined): boolean | number | string {
  const v = raw?.trim()
  if (!v || /^(false|no|off)$/i.test(v)) return false
  if (/^\d+$/.test(v)) {
    const n = Number(v)
    return n === 0 ? false : n
  }
  if (/^(true|yes|on)$/i.test(v)) return true
  return v
}
