import { API_BASE } from './repository'

/*
  The one place the frontend talks to the backend for anything beyond the
  catalogue snapshot.

  Two principles shape it:

  1. THE NETWORK IS OPTIONAL. Every call can fail — bad showroom Wi-Fi, backend
     down, no account yet — and none of those may interrupt the owner. So calls
     return a discriminated result rather than throwing, and callers treat a
     failure as "not synced yet", never as an error to show a client.

  2. AUTH IS AMBIENT. A bearer token, when present, rides on every request. A
     401 means the session lapsed; the token is cleared and the app drops to
     guest mode (catalogue still works from the snapshot). Nothing blocks.
*/

const TOKEN_KEY = 'hybrid.auth.token'
const DEVICE_KEY = 'hybrid.device.id'

/* A stable per-iPad id, so favourites and saved work are scoped to this device
   even before anyone signs in (spec §23 — no client logins). */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id) {
      id = `dev-${crypto.randomUUID()}`
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    return 'dev-ephemeral'
  }
}

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}
export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch { /* private mode — session only */ }
}

/* Notified when a 401 clears the token, so the auth store can update the UI. */
type SessionLostHandler = () => void
let onSessionLost: SessionLostHandler | null = null
export function setSessionLostHandler(fn: SessionLostHandler | null): void {
  onSessionLost = fn
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; offline: boolean }

interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** Requests time out rather than hanging a showroom on a dead connection. */
  timeoutMs?: number
  /** Skip the auth header (login itself, before a token exists). */
  noAuth?: boolean
  /*
    Set on the endpoints that verify a password SUBMITTED IN THE BODY.

    A 401 normally means the session lapsed, and the client responds by dropping
    the token and signing the owner out. But /change-password and DELETE /me
    also answer 401 — for a mistyped CURRENT password — and treating that the
    same way signs the owner out of the iPad in their hand for making a typo.
    On those two, a 401 is an answer about the password, not about the session.
  */
  passwordInBody?: boolean
  /** Why this change is being made — see withReason() below. */
  reason?: string
}

/*
  THE REASON FOR A CHANGE.

  The server insists on one for every edit and removal, and shows it to every
  admin in Activity. It travels in a header, URI-encoded so any language
  survives. A single Save often makes several requests — the details, then a
  photograph, then the gallery — so the screen asks ONCE and wraps the lot:

    await withReason('Price list from the factory', async () => { … })

  Every request inside carries it. A request can also pass { reason } itself.
*/
let currentReason: string | null = null

export async function withReason<T>(reason: string, work: () => Promise<T>): Promise<T> {
  const previous = currentReason
  currentReason = reason
  try {
    return await work()
  } finally {
    currentReason = previous
  }
}

function reasonHeader(explicit?: string): Record<string, string> {
  const reason = explicit ?? currentReason
  return reason ? { 'X-Change-Reason': encodeURIComponent(reason) } : {}
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<ApiResult<T>> {
  const { method = 'GET', body, timeoutMs = 8000, noAuth = false, passwordInBody = false } = opts

  const headers: Record<string, string> = method === 'GET' ? {} : reasonHeader(opts.reason)
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const token = getToken()
  if (token && !noAuth) headers.Authorization = `Bearer ${token}`

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (res.status === 401 && !noAuth && !passwordInBody) {
      /* The session lapsed. Drop to guest — the app keeps working locally. */
      setToken(null)
      onSessionLost?.()
    }

    if (!res.ok) {
      const error = await res.json().then((j) => j?.error).catch(() => null)
      return { ok: false, status: res.status, error: error ?? res.statusText, offline: false }
    }

    /* 204 and empty bodies are valid successes. */
    const text = await res.text()
    const data = text ? (JSON.parse(text) as T) : (undefined as T)
    return { ok: true, data }
  } catch (err) {
    /* Timeout, DNS failure, backend down — all "offline" from the app's view. */
    const aborted = err instanceof DOMException && err.name === 'TimeoutError'
    return {
      ok: false,
      status: 0,
      error: aborted ? 'The Tile Theory server did not respond.' : 'Cannot reach the Tile Theory server.',
      offline: true,
    }
  }
}

/*
  Uploading a file.

  Separate from api() because that helper JSON-stringifies every body, which a
  File cannot survive. Two further differences matter here:

   · NO Content-Type header is set. The browser must write it itself so it can
     append the multipart boundary; setting it by hand produces a body the
     server cannot parse.
   · A much longer timeout. A 360° panorama over showroom Wi-Fi is nothing like
     an 8-second JSON call, and timing out halfway through a 40MB upload wastes
     the whole transfer.
*/
export async function apiUpload<T>(
  path: string,
  file: File,
  opts: { field?: string; timeoutMs?: number } = {},
): Promise<ApiResult<T>> {
  const { field = 'file', timeoutMs = 180_000 } = opts

  const form = new FormData()
  form.append(field, file)

  const headers: Record<string, string> = reasonHeader()
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (res.status === 401) {
      setToken(null)
      onSessionLost?.()
    }

    if (!res.ok) {
      const error = await res.json().then((j) => j?.error).catch(() => null)
      return { ok: false, status: res.status, error: error ?? res.statusText, offline: false }
    }

    const text = await res.text()
    return { ok: true, data: (text ? JSON.parse(text) : undefined) as T }
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'TimeoutError'
    return {
      ok: false,
      status: 0,
      error: aborted
        ? 'The upload timed out. A very large file on a slow connection can do this.'
        : 'Cannot reach the Tile Theory server.',
      offline: true,
    }
  }
}
