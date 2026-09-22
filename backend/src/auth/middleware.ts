import type { Request, Response, NextFunction } from 'express'
import { ApiError } from '../http.js'
import { resolveSession, type AuthedUser } from './sessions.js'

/*
  Request authentication.

  Two levels, matching the two roles:
    requireAuth  — signed in (owner or admin): the showroom's own work
    requireAdmin — admin only: editing the catalogue everyone else reads

  What stays public is deliberate and short: the client's share page and its PDF.
  The client scans a QR on their own phone and must never meet a login screen —
  that is the entire point of the closing ritual (spec §11).
*/

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthedUser
      authToken?: string
    }
  }
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim() || null
  }
  return null
}

/** Attaches req.user when a valid token is present. Never rejects. */
export async function attachUser(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = bearerToken(req)
    if (token) {
      const user = await resolveSession(token)
      if (user) {
        req.user = user
        req.authToken = token
      }
    }
  } catch (err) {
    console.error('[auth] session lookup failed:', err)
  }
  next()
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    next(new ApiError(401, 'Sign in to continue.'))
    return
  }
  next()
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    next(new ApiError(401, 'Sign in to continue.'))
    return
  }
  if (req.user.role !== 'admin') {
    next(new ApiError(403, 'This needs an administrator account.'))
    return
  }
  next()
}
