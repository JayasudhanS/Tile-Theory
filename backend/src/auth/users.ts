import { randomUUID } from 'node:crypto'
import { eq, sql, asc, and, isNull } from 'drizzle-orm'
import { db } from '../db/client.js'
import { users, type UserRow } from '../db/schema.js'
import { hashPassword, checkPasswordStrength } from './passwords.js'

/*
  Staff accounts. No client logins exist anywhere in Tile Theory (spec §23).
*/

const now = () => new Date().toISOString()

/* Emails are matched case-insensitively; stored lowercase so the unique index
   actually prevents "Owner@x.com" and "owner@x.com" both existing. */
const normaliseEmail = (email: string) => email.trim().toLowerCase()

export async function findByEmail(email: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users)
    .where(eq(users.email, normaliseEmail(email))).limit(1)
  return row
}

export async function findById(id: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1)
  return row
}

export async function countUsers(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(users)
  return row?.n ?? 0
}

export async function listUsers() {
  return db.select({
    id: users.id, email: users.email, name: users.name, phone: users.phone, role: users.role, status: users.status,
    disabledAt: users.disabledAt, lastLoginAt: users.lastLoginAt, createdAt: users.createdAt,
  }).from(users).orderBy(asc(users.createdAt))
}

export async function createUser(input: {
  email: string; password: string; name?: string; phone?: string; role?: 'owner' | 'admin'
  /** 'pending' for a request to join, which an admin approves. */
  status?: 'active' | 'pending'
}): Promise<UserRow> {
  const email = normaliseEmail(input.email)

  const weak = checkPasswordStrength(input.password)
  if (weak) throw new Error(weak)

  if (await findByEmail(email)) {
    throw new Error('An account with that email already exists.')
  }

  const row = {
    id: randomUUID(),
    email,
    name: input.name?.trim() || email.split('@')[0] || 'User',
    phone: input.phone?.trim() ?? '',
    passwordHash: await hashPassword(input.password),
    role: input.role ?? 'owner',
    status: input.status ?? 'active',
    disabledAt: null,
    lastLoginAt: null,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(users).values(row)
  return row
}

export async function setPassword(userId: string, password: string): Promise<void> {
  const weak = checkPasswordStrength(password)
  if (weak) throw new Error(weak)
  await db.update(users)
    .set({ passwordHash: await hashPassword(password), updatedAt: now() })
    .where(eq(users.id, userId))
}

export async function recordLogin(userId: string): Promise<void> {
  await db.update(users).set({ lastLoginAt: now() }).where(eq(users.id, userId))
}

export async function setRole(userId: string, role: 'owner' | 'admin'): Promise<void> {
  await db.update(users).set({ role, updatedAt: now() }).where(eq(users.id, userId))
}

export async function setDisabled(userId: string, disabled: boolean): Promise<void> {
  await db.update(users)
    .set({ disabledAt: disabled ? now() : null, updatedAt: now() })
    .where(eq(users.id, userId))
}

/*
  Guards against locking the catalogue out of its own admin area: the last
  enabled admin cannot be demoted, disabled or deleted.
*/
export async function isLastActiveAdmin(userId: string): Promise<boolean> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(users)
    .where(sql`role = 'admin' and status = 'active' and disabled_at is null and id <> ${userId}`)
  return (row?.n ?? 0) === 0
}

export async function deleteUser(userId: string): Promise<void> {
  await db.delete(users).where(eq(users.id, userId))
}

/*
  An account created by an administrator, with NO password of its own.

  The invited person sets their own password through a one-time setup link, so
  nothing here ever knows it. The alternative — an admin inventing a password
  and passing it along — means the credential travels through a chat message or
  a sticky note, and is usually never changed.

  The row still needs a password_hash (the column is NOT NULL and login reads
  it), so it gets an unusable placeholder: a random 64-byte value that is hashed
  and immediately discarded. No password can produce it, so the account cannot
  be signed into until setup completes. It is not an empty string or a known
  default, either of which would be a real credential.
*/
export async function createInvitedUser(input: {
  email: string; name: string; role: 'owner' | 'admin'
}): Promise<UserRow> {
  const email = normaliseEmail(input.email)
  if (await findByEmail(email)) {
    throw new Error('An account with that email already exists.')
  }

  const unusable = randomUUID() + randomUUID()

  const row = {
    id: randomUUID(),
    email,
    name: input.name.trim() || email.split('@')[0] || 'User',
    phone: '',
    passwordHash: await hashPassword(unusable),
    role: input.role,
    /* Invited by an admin, so already approved. */
    status: 'active' as const,
    disabledAt: null,
    lastLoginAt: null,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(users).values(row)
  return row
}

/*
  The number printed on the PDFs this person shares. Digits, spaces and the
  usual punctuation only; blank clears it.
*/
export async function setPhone(userId: string, phone: string): Promise<void> {
  const clean = phone.trim()
  if (clean && !/^\+?[\d\s().-]{6,24}$/.test(clean)) throw new Error('That does not look like a phone number.')
  await db.update(users).set({ phone: clean, updatedAt: now() }).where(eq(users.id, userId))
}

/** Rename an account. Trimmed, and never allowed to become blank. */
export async function setName(userId: string, name: string): Promise<void> {
  const clean = name.trim()
  if (!clean) throw new Error('A name is required.')
  if (clean.length > 120) throw new Error('That name is too long.')
  await db.update(users).set({ name: clean, updatedAt: now() }).where(eq(users.id, userId))
}

/*
  Change the address an account signs in with.

  Normalised the same way as everywhere else, and checked for a clash — the
  unique index would catch it regardless, but as an opaque constraint error
  rather than something an administrator can act on.
*/
export async function setEmail(userId: string, email: string): Promise<void> {
  const clean = normaliseEmail(email)
  if (!clean) throw new Error('An email address is required.')
  const existing = await findByEmail(clean)
  if (existing && existing.id !== userId) {
    throw new Error('Another account already uses that email.')
  }
  await db.update(users).set({ email: clean, updatedAt: now() }).where(eq(users.id, userId))
}

/** Role and status counts for the admin overview. */
export async function userStats() {
  /* A request to join is not an account yet: it is counted on its own. */
  const [row] = await db.select({
    total: sql<number>`sum(case when status = 'active' then 1 else 0 end)`,
    admins: sql<number>`sum(case when status = 'active' and role = 'admin' then 1 else 0 end)`,
    owners: sql<number>`sum(case when status = 'active' and role = 'owner' then 1 else 0 end)`,
    disabled: sql<number>`sum(case when status = 'active' and disabled_at is not null then 1 else 0 end)`,
    pending: sql<number>`sum(case when status = 'pending' then 1 else 0 end)`,
  }).from(users)
  return {
    total: row?.total ?? 0,
    admins: row?.admins ?? 0,
    owners: row?.owners ?? 0,
    disabled: row?.disabled ?? 0,
    active: (row?.total ?? 0) - (row?.disabled ?? 0),
    pending: row?.pending ?? 0,
  }
}

/*
  A REQUEST TO JOIN, APPROVED. The admin decides the role at the same moment —
  most requests are showroom staff (a User), the odd one is another admin.
*/
export async function approveUser(userId: string, role: 'owner' | 'admin'): Promise<void> {
  await db.update(users).set({ status: 'active', role, updatedAt: now() }).where(eq(users.id, userId))
}

/** Is there an administrator who can sign in and approve requests? */
export async function hasActiveAdmin(): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), isNull(users.disabledAt)))
    .limit(1)
  return Boolean(row)
}
