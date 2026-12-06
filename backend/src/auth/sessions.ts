import { randomBytes, createHash, randomUUID } from 'node:crypto'
import { eq, and, isNull, desc, lt, gt, ne, sql } from 'drizzle-orm'
import { db } from '../db/client.js'
import { sessions, users, type UserRow } from '../db/schema.js'

/*
  Server-side sessions.

  Bearer tokens rather than cookies: the iPad app is served from a different
  origin to the API, and cross-origin cookies would need SameSite=None; Secure —
  which means no HTTPS, no login, including in development. A bearer token in an
  Authorization header sidesteps that entirely.

  Revocable by design. A stateless JWT cannot be withdrawn before it expires,
  and "an iPad went missing from the showroom" is a scenario that has to be
  answerable in seconds.

  Only a SHA-256 of the token is stored, so a leaked database yields no usable
  sessions.
*/

const TOKEN_BYTES = 32
const SESSION_DAYS = 30

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
const now = () => new Date().toISOString()

export interface AuthedUser {
  id: string
  email: string
  name: string
  /** Printed with the name on PDFs this person shares; '' until set. */
  phone: string
  role: 'owner' | 'admin'
}

export const publicUser = (u: UserRow): AuthedUser => ({
  id: u.id, email: u.email, name: u.name, phone: u.phone ?? '', role: u.role,
})

/** Issues a session. The raw token is returned once and never stored. */
export async function createSession(userId: string, deviceLabel = ''): Promise<{
  token: string; expiresAt: string
}> {
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()

  await db.insert(sessions).values({
    id: randomUUID(),
    userId,
    tokenHash: hashToken(token),
    deviceLabel: deviceLabel.slice(0, 120),
    expiresAt: expires,
    revokedAt: null,
    lastSeenAt: now(),
    createdAt: now(),
  })

  return { token, expiresAt: expires }
}

/**
 * Resolves a bearer token to its user, or null.
 * Rejects revoked, expired and disabled-account sessions.
 */
export async function resolveSession(token: string): Promise<AuthedUser | null> {
  if (!token) return null

  const [row] = await db.select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
    .limit(1)

  if (!row) return null
  if (new Date(row.session.expiresAt).getTime() < Date.now()) return null
  if (row.user.disabledAt) return null

  /* Fire-and-forget: a failed activity stamp must never block a request. */
  void db.update(sessions).set({ lastSeenAt: now() })
    .where(eq(sessions.id, row.session.id))
    .catch(() => { /* activity tracking is best-effort */ })

  return publicUser(row.user)
}

export async function revokeSession(token: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: now() })
    .where(eq(sessions.tokenHash, hashToken(token)))
}

/** Signs a user out everywhere — the answer to a lost or stolen device. */
export async function revokeAllSessions(userId: string): Promise<number> {
  const result = await db.update(sessions).set({ revokedAt: now() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
  return result.rowsAffected ?? 0
}

export async function listSessions(userId: string) {
  return db.select({
    id: sessions.id,
    deviceLabel: sessions.deviceLabel,
    createdAt: sessions.createdAt,
    lastSeenAt: sessions.lastSeenAt,
    expiresAt: sessions.expiresAt,
    revokedAt: sessions.revokedAt,
  }).from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.createdAt))
}

export async function revokeSessionById(userId: string, sessionId: string): Promise<boolean> {
  const result = await db.update(sessions).set({ revokedAt: now() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
  return (result.rowsAffected ?? 0) > 0
}

/** Housekeeping: drop sessions that expired a while ago. */
export async function purgeExpiredSessions(): Promise<number> {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const result = await db.delete(sessions).where(lt(sessions.expiresAt, cutoff))
  return result.rowsAffected ?? 0
}

/*
  Every live session across all accounts — the admin Sessions screen.

  Joined to users so a row can say WHO, which is the only reason an
  administrator is looking. Note what is not selected: token_hash never leaves
  this file, and there is no code path anywhere that returns it.
*/
export async function listAllSessions() {
  return db.select({
    id: sessions.id,
    userId: sessions.userId,
    userName: users.name,
    userEmail: users.email,
    userRole: users.role,
    deviceLabel: sessions.deviceLabel,
    createdAt: sessions.createdAt,
    lastSeenAt: sessions.lastSeenAt,
    expiresAt: sessions.expiresAt,
    revokedAt: sessions.revokedAt,
  })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now())))
    .orderBy(desc(sessions.lastSeenAt))
}

/** Revoke one session regardless of owner — admin action, so no user scoping. */
export async function adminRevokeSession(sessionId: string): Promise<boolean> {
  const result = await db.update(sessions).set({ revokedAt: now() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
  return (result.rowsAffected ?? 0) > 0
}

/**
 * Every session for this user except the one making the request.
 *
 * "Sign out my other devices" must not sign the user out of the device they
 * are standing at — that turns a security action into an accidental lockout.
 */
export async function revokeOtherSessions(userId: string, keepToken: string): Promise<number> {
  const keepHash = hashToken(keepToken)
  const result = await db.update(sessions).set({ revokedAt: now() })
    .where(and(
      eq(sessions.userId, userId),
      isNull(sessions.revokedAt),
      ne(sessions.tokenHash, keepHash),
    ))
  return result.rowsAffected ?? 0
}

/** How many sessions are live right now — the admin overview. */
export async function sessionStats() {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(sessions)
    .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now())))
  return { active: row?.n ?? 0 }
}
