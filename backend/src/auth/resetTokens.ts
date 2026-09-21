import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { eq, and, isNull, lt, sql } from 'drizzle-orm'
import { db } from '../db/client.js'
import { passwordResetTokens, users, type PasswordResetTokenRow } from '../db/schema.js'

/*
  One-time tokens for password reset and first-time account setup.

  Three rules make this safe, and all three are load-bearing:

  1. THE RAW TOKEN IS NEVER STORED. Only a SHA-256 of it goes to the database.
     A stored token is a password-equivalent secret in plain text, which is
     precisely what this mechanism exists to avoid. The raw value is returned
     exactly once, to the caller that created it, and never again.

  2. THE TOKEN IS CRYPTOGRAPHICALLY RANDOM. 32 bytes from randomBytes, not
     Math.random, not a uuid, and never a user id — anything guessable or
     derivable from public information is an account takeover.

  3. IT IS ONE-TIME AND TIME-LIMITED. Issuing a new token retires every unused
     token the user already had, so a forwarded old email cannot be replayed.

  SHA-256 rather than scrypt is deliberate here, unlike passwords: this is a
  128-bit random value with a one-hour life, so there is no dictionary to attack
  and nothing for a slow hash to buy. Using scrypt would only make verification
  slow enough to be a denial-of-service surface.
*/

const now = () => new Date().toISOString()

/** A reset is a recovery action; a setup is a brand-new account's first password. */
export type TokenKind = 'reset' | 'setup'

/*
  A recovery link is emailed and acted on within minutes. An invitation may sit
  in an inbox over a weekend, so it gets longer — but not indefinitely, because
  an unused invitation is a standing key to an account nobody is watching.
*/
export const LIFETIME_MS: Record<TokenKind, number> = {
  reset: 60 * 60 * 1000,        // 1 hour
  setup: 7 * 24 * 60 * 60 * 1000, // 7 days
}

const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex')

export interface IssuedToken {
  /** The raw token. Shown once, never stored, never logged. */
  token: string
  expiresAt: string
  kind: TokenKind
}

/**
 * Issues a token for a user, retiring any unused ones they already hold.
 *
 * Retiring matters: without it, a user who requests three resets ends up with
 * three live keys to their account, and only the newest is being watched.
 */
export async function issueToken(userId: string, kind: TokenKind): Promise<IssuedToken> {
  await db.update(passwordResetTokens)
    .set({ usedAt: now() })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)))

  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + LIFETIME_MS[kind]).toISOString()

  await db.insert(passwordResetTokens).values({
    id: randomUUID(),
    userId,
    tokenHash: hashToken(token),
    kind,
    expiresAt,
    usedAt: null,
    createdAt: now(),
  })

  return { token, expiresAt, kind }
}

export type TokenState =
  | { ok: true; row: PasswordResetTokenRow; user: { id: string; email: string; name: string } }
  | { ok: false; reason: 'unknown' | 'used' | 'expired' }

/**
 * Looks a token up without consuming it — used by the reset page to decide what
 * to render before the user has typed anything.
 *
 * The three failure reasons are distinguished deliberately. Unlike login, there
 * is nothing to enumerate: the caller already holds a 256-bit secret, so telling
 * them it expired rather than "invalid" costs nothing and saves them guessing
 * why a link they were legitimately sent does not work.
 */
export async function inspectToken(raw: string): Promise<TokenState> {
  if (!raw || raw.length < 16) return { ok: false, reason: 'unknown' }

  const [row] = await db.select().from(passwordResetTokens)
    .where(eq(passwordResetTokens.tokenHash, hashToken(raw))).limit(1)

  if (!row) return { ok: false, reason: 'unknown' }
  if (row.usedAt) return { ok: false, reason: 'used' }
  if (new Date(row.expiresAt).getTime() < Date.now()) return { ok: false, reason: 'expired' }

  const [user] = await db.select({ id: users.id, email: users.email, name: users.name })
    .from(users).where(eq(users.id, row.userId)).limit(1)
  if (!user) return { ok: false, reason: 'unknown' }

  return { ok: true, row, user }
}

/**
 * Marks a token used. Returns false if something else consumed it first.
 *
 * The conditional UPDATE is what makes this atomic: two requests racing with the
 * same token both pass inspectToken(), and only the one whose UPDATE actually
 * matches a row still holding `used_at IS NULL` may proceed.
 */
export async function consumeToken(tokenId: string): Promise<boolean> {
  const result = await db.update(passwordResetTokens)
    .set({ usedAt: now() })
    .where(and(eq(passwordResetTokens.id, tokenId), isNull(passwordResetTokens.usedAt)))
  return (result.rowsAffected ?? 0) > 0
}

/**
 * Constant-time comparison helper, for callers that need to compare two raw
 * tokens rather than look one up.
 */
export function tokensMatch(a: string, b: string): boolean {
  const ab = Buffer.from(hashToken(a), 'hex')
  const bb = Buffer.from(hashToken(b), 'hex')
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** Housekeeping: expired and long-used tokens are of no further use. */
export async function purgeStaleTokens(): Promise<number> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const result = await db.delete(passwordResetTokens)
    .where(sql`(${passwordResetTokens.usedAt} is not null and ${passwordResetTokens.usedAt} < ${cutoff})
               or ${passwordResetTokens.expiresAt} < ${cutoff}`)
  return result.rowsAffected ?? 0
}

/** How many live tokens a user holds — surfaced in the admin user drawer. */
export async function liveTokenCount(userId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(passwordResetTokens)
    .where(and(
      eq(passwordResetTokens.userId, userId),
      isNull(passwordResetTokens.usedAt),
      sql`${passwordResetTokens.expiresAt} > ${now()}`,
    ))
  return row?.n ?? 0
}

/** Unused for now but kept beside its siblings — drops every live token. */
export async function revokeTokensFor(userId: string): Promise<void> {
  await db.update(passwordResetTokens).set({ usedAt: now() })
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)))
}

export { lt }
