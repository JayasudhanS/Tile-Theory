import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { route, param, parseBody, ApiError, notFound } from '../http.js'
import { verifyPassword } from '../auth/passwords.js'
import * as usersRepo from '../auth/users.js'
import {
  createSession, revokeSession, revokeAllSessions,
  listSessions, revokeSessionById, publicUser,
  listAllSessions, adminRevokeSession, revokeOtherSessions, sessionStats,
} from '../auth/sessions.js'
import { inspectToken, consumeToken } from '../auth/resetTokens.js'
import { requireAuth, requireAdmin } from '../auth/middleware.js'
import { rateLimit, clearRateLimit } from '../auth/rateLimit.js'
import { record, requireReason, diff } from '../activity.js'

/*
  Sign-in and account management for showroom staff.

  INVITE-ONLY. Nobody can ask for an account and nobody can use the app without
  one: an Admin creates every login — a name, a username, a password and a role
  (Admin or Sales person) — and hands it over. There is no public sign-up, no
  request queue and no email recovery; a forgotten password is set again by an
  Admin from Admin → Users. No client logins exist anywhere (spec §23): the
  client's share page and PDF stay public, by link.

  The two roles, as stored:  'admin' = Admin · 'owner' = Sales person.
*/

export const authRouter = Router()

/*
  AN IDENTIFIER, NOT AN EMAIL ADDRESS.

  Signing in required `z.string().email()`, so a showroom had to invent an
  address to make an account — there was never any email VERIFICATION in
  Tile Theory (no confirmation link, no verified flag, nothing gating a new account),
  only a format rule that made the field look like one.

  So the rule is relaxed rather than a column added: a username, or a full email
  for anyone who prefers one. The `users.email` column keeps its name and its
  unique index; what changes is that it now holds whatever the owner signs in
  with. `normaliseEmail` already trims and lowercases, which is exactly the
  right treatment for a username too.

  THE ONE CONSEQUENCE, and it is real: password recovery sends a link to an
  address. An account whose identifier is `gowtham` has nowhere to send it. That
  path still requires a genuine email and says so.
*/
const identifier = z.string()
  .min(3, 'Enter at least three characters.')
  .max(200)
  .refine(
    (s) => /^[a-z0-9._+-]+(@[a-z0-9-]+(\.[a-z0-9-]+)+)?$/.test(s.trim().toLowerCase()),
    'Use letters, numbers, dots, dashes or underscores — or a full email address.',
  )

const loginSchema = z.object({
  email: identifier,
  password: z.string().min(1, 'Enter your password.').max(200),
  deviceLabel: z.string().max(120).optional(),
})

/*
  Login is the one endpoint worth attacking, so it is limited twice: per email,
  so one account cannot be ground down, and per IP, so one machine cannot sweep
  many accounts.
*/
authRouter.post('/login', route(async (req, res) => {
  const { email, password, deviceLabel } = parseBody(loginSchema, req.body)

  const ip = req.ip ?? 'unknown'
  const byEmail = rateLimit(`login:email:${email.toLowerCase()}`, 8, 15 * 60_000)
  const byIp = rateLimit(`login:ip:${ip}`, 30, 15 * 60_000)
  const limited = !byEmail.allowed ? byEmail : !byIp.allowed ? byIp : null
  if (limited) {
    res.set('Retry-After', String(limited.retryAfterSeconds))
    throw new ApiError(429, `Too many sign-in attempts. Try again in ${Math.ceil(limited.retryAfterSeconds / 60)} minute(s).`)
  }

  const user = await usersRepo.findByEmail(email)

  /*
    One message for every failure, and the hash is verified even when no such
    account exists. Distinguishing "no such user" from "wrong password" — by
    wording or by response time — hands an attacker a list of valid emails.
  */
  const DUMMY = 'scrypt$16384$8$1$00000000000000000000000000000000$00'
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY)

  if (!user || !ok || user.disabledAt) {
    throw new ApiError(401, 'That username and password do not match.')
  }

  /* A request to join from the old sign-up flow is not an account. */
  if (user.status === 'pending') {
    throw new ApiError(401, 'That username and password do not match.')
  }

  clearRateLimit(`login:email:${email.toLowerCase()}`)

  const { token, expiresAt } = await createSession(user.id, deviceLabel ?? '')
  await usersRepo.recordLogin(user.id)

  res.json({ token, expiresAt, user: publicUser(user) })
}))

authRouter.post('/logout', requireAuth, route(async (req, res) => {
  if (req.authToken) await revokeSession(req.authToken)
  res.json({ signedOut: true })
}))

/** Who am I? Used by the iPad on boot to decide whether to show a login screen. */
authRouter.get('/me', requireAuth, route((req, res) => {
  res.json({ user: req.user })
}))

/*
  Your own name and phone number — what the PDFs you share are signed with.
  A sales person sets these themselves; nothing else about an account is
  theirs to change.
*/
const profileSchema = z.object({
  name: z.string().min(1, 'A name is required.').max(120).optional(),
  phone: z.string().max(24).regex(/^$|^\+?[\d\s().-]{6,24}$/, 'That does not look like a phone number.').optional(),
})
authRouter.patch('/me', requireAuth, route(async (req, res) => {
  const input = parseBody(profileSchema, req.body)
  try {
    if (input.name) await usersRepo.setName(req.user!.id, input.name)
    if (input.phone !== undefined) await usersRepo.setPhone(req.user!.id, input.phone)
  } catch (err) {
    throw new ApiError(400, (err as Error).message)
  }
  const after = (await usersRepo.findById(req.user!.id))!
  res.json({ user: publicUser(after) })
}))

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(1).max(200),
})

authRouter.post('/change-password', requireAuth, route(async (req, res) => {
  const { currentPassword, newPassword } = parseBody(passwordSchema, req.body)
  const user = await usersRepo.findById(req.user!.id)
  if (!user) throw notFound('Account not found')

  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new ApiError(401, 'Your current password is not correct.')
  }

  try {
    await usersRepo.setPassword(user.id, newPassword)
  } catch (err) {
    throw new ApiError(400, (err as Error).message)
  }

  /* Changing a password signs out every other device — the expected outcome
     when the reason for changing it is that someone else may know it. */
  await revokeAllSessions(user.id)
  const { token, expiresAt } = await createSession(user.id, 'after password change')
  res.json({ changed: true, token, expiresAt })
}))

/*
  DELETE YOUR OWN ACCOUNT.

  The reference app puts this in the account menu, in red, under Logout. It is
  the one irreversible thing a signed-in owner can do to themselves, so it is
  guarded three ways:

  · the CURRENT PASSWORD is required, because the menu is one tap from a screen
    an owner leaves unlocked on a showroom counter;
  · the LAST ADMINISTRATOR cannot delete themselves, exactly as they cannot be
    deleted by the admin route above — an app nobody can administer is worse
    than an account nobody wanted;
  · every session is revoked first, so the moment it succeeds the iPad in the
    owner's hand is signed out rather than holding a token for a row that no
    longer exists.

  The work itself (designs, saved rooms, favourites) is deleted with the row by
  the same cascade the admin route relies on.
*/
const deleteMeSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm.').max(200),
})

authRouter.delete('/me', requireAuth, route(async (req, res) => {
  const { password } = parseBody(deleteMeSchema, req.body)
  const user = await usersRepo.findById(req.user!.id)
  if (!user) throw notFound('Account not found')

  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new ApiError(401, 'That password is not correct.')
  }
  if (user.role === 'admin' && await usersRepo.isLastActiveAdmin(user.id)) {
    throw new ApiError(409, 'This is the only administrator account and cannot be deleted.')
  }

  await revokeAllSessions(user.id)
  await usersRepo.deleteUser(user.id)
  res.json({ deleted: true })
}))

/* ---- the owner's own devices ---- */

authRouter.get('/sessions', requireAuth, route(async (req, res) => {
  res.json(await listSessions(req.user!.id))
}))

authRouter.delete('/sessions/:id', requireAuth, route(async (req, res) => {
  const ok = await revokeSessionById(req.user!.id, param(req, 'id'))
  if (!ok) throw notFound('Session not found')
  res.json({ revoked: true })
}))

/* ---- account administration ---- */

/*
  A NEW LOGIN, made by an Admin: the username they will sign in with, the
  password the Admin chose for them, and whether they are an Admin or a Sales
  person. The password is checked for strength like every other.
*/
const createUserSchema = z.object({
  email: identifier,
  password: z.string().min(1, 'Choose a password for them.').max(200),
  name: z.string().min(1, 'A name is required.').max(120),
  /* Printed, with the name, on the PDFs they share. */
  phone: z.string().max(24).regex(/^$|^\+?[\d\s().-]{6,24}$/, 'That does not look like a phone number.').optional(),
  role: z.enum(['owner', 'admin']),
})

authRouter.get('/users', requireAdmin, route(async (_req, res) => {
  res.json(await usersRepo.listUsers())
}))

authRouter.post('/users', requireAdmin, route(async (req, res) => {
  const input = parseBody(createUserSchema, req.body)
  let user
  try {
    user = await usersRepo.createUser(input)
  } catch (err) {
    throw new ApiError(400, (err as Error).message)
  }
  await record(req, {
    action: 'created', entityType: 'account', entityId: user.id,
    entityName: `${user.name} (${user.email}) · ${user.role === 'admin' ? 'Admin' : 'Sales person'}`,
  })
  res.status(201).json(publicUser(user))
}))

const updateUserSchema = z.object({
  /* Name and email were previously not editable at all — an administrator
     could change a role but not correct a typo in the address someone signs
     in with. */
  name: z.string().min(1, 'A name is required.').max(120).optional(),
  phone: z.string().max(24).regex(/^$|^\+?[\d\s().-]{6,24}$/, 'That does not look like a phone number.').optional(),
  /* The same identifier rule as signup, or an administrator could not correct
     a typo in a USERNAME — only in an address. */
  email: identifier.optional(),
  role: z.enum(['owner', 'admin']).optional(),
  disabled: z.boolean().optional(),
  password: z.string().min(1).max(200).optional(),
})

authRouter.patch('/users/:id', requireAdmin, route(async (req, res) => {
  const id = param(req, 'id')
  const input = parseBody(updateUserSchema, req.body)
  const reason = requireReason(req, 'changing this account')
  const target = await usersRepo.findById(id)
  if (!target) throw notFound('Account not found')

  /* Never let the catalogue be locked out of its own admin area. */
  const removesAdmin = input.role === 'owner' || input.disabled === true
  if (removesAdmin && target.role === 'admin' && await usersRepo.isLastActiveAdmin(id)) {
    throw new ApiError(409, 'This is the only administrator. Promote someone else first.')
  }

  try {
    if (input.name) await usersRepo.setName(id, input.name)
    if (input.phone !== undefined) await usersRepo.setPhone(id, input.phone)
    if (input.email) await usersRepo.setEmail(id, input.email)
    if (input.role) await usersRepo.setRole(id, input.role)
    if (input.disabled !== undefined) await usersRepo.setDisabled(id, input.disabled)
    if (input.password) {
      await usersRepo.setPassword(id, input.password)
      await revokeAllSessions(id)
    }
  } catch (err) {
    throw new ApiError(400, (err as Error).message)
  }

  if (input.disabled === true) await revokeAllSessions(id)
  const after = (await usersRepo.findById(id))!

  /* What changed, in words an admin reads — never the password itself. */
  const changes = diff(
    { name: target.name, phone: target.phone, username: target.email, role: target.role, disabled: Boolean(target.disabledAt) },
    { name: after.name, phone: after.phone, username: after.email, role: after.role, disabled: Boolean(after.disabledAt) },
    ['name', 'phone', 'username', 'role', 'disabled'],
  )
  if (input.password) changes.password = ['—', 'set by an admin']
  const action = input.disabled === true ? 'disabled'
    : input.disabled === false && target.disabledAt ? 'enabled'
    : input.role && input.role !== target.role ? 'role-changed' : 'edited'
  await record(req, {
    action, entityType: 'account', entityId: id,
    entityName: `${after.name} (${after.email})`, reason, changes,
  })
  res.json(publicUser(after))
}))

authRouter.delete('/users/:id', requireAdmin, route(async (req, res) => {
  const id = param(req, 'id')
  const target = await usersRepo.findById(id)
  if (!target) throw notFound('Account not found')
  if (target.role === 'admin' && await usersRepo.isLastActiveAdmin(id)) {
    throw new ApiError(409, 'This is the only administrator and cannot be deleted.')
  }
  if (id === req.user!.id) {
    throw new ApiError(409, 'You cannot delete the account you are signed in with.')
  }
  const reason = requireReason(req, 'deleting this account')
  await usersRepo.deleteUser(id)
  await record(req, {
    action: 'deleted', entityType: 'account', entityId: id,
    entityName: `${target.name} (${target.email})`, reason,
  })
  res.json({ deleted: true })
}))

/* ================================================================
   Password recovery and first-time account setup
   ================================================================

   Deliberately separate from /change-password. That endpoint requires an
   authenticated session and the CURRENT password; recovery exists precisely
   for people who have neither. Reusing it would have meant weakening it.
*/

/*
  What a reset page needs before the user types anything: is this link usable,
  and whose account is it for?

  Unlike login there is nothing to enumerate here — the caller already holds a
  256-bit secret — so saying "expired" rather than "invalid" costs nothing and
  saves them guessing why a link they were legitimately sent will not work.
*/
/*
  Both are public by nature — the person holding a link has no session yet — so
  they are limited per visitor like every other public route. The token itself
  is 256 random bits and cannot be guessed; this stops the endpoints being used
  as a free way to make the server do database lookups.
*/
const redeemLimit: RequestHandler = (req, _res, next) => {
  const quota = rateLimit(`redeem:${req.ip ?? 'unknown'}`, 30, 15 * 60_000)
  if (!quota.allowed) {
    next(new ApiError(429, 'Too many attempts. Try again in a few minutes.'))
    return
  }
  next()
}

authRouter.get('/reset/:token', redeemLimit, route(async (req, res) => {
  const state = await inspectToken(param(req, 'token'))
  if (!state.ok) {
    res.json({ valid: false, reason: state.reason })
    return
  }
  res.json({
    valid: true,
    kind: state.row.kind,
    email: state.user.email,
    name: state.user.name,
    expiresAt: state.row.expiresAt,
  })
}))

const resetSchema = z.object({
  token: z.string().min(16).max(400),
  password: z.string().min(1).max(200),
  /* Setup links let the invited person correct the name the admin typed. */
  name: z.string().max(120).optional(),
})

authRouter.post('/reset-password', redeemLimit, route(async (req, res) => {
  const { token, password, name } = parseBody(resetSchema, req.body)

  const state = await inspectToken(token)
  if (!state.ok) {
    const message = state.reason === 'expired'
      ? 'This link has expired. Ask for a new one.'
      : state.reason === 'used'
        ? 'This link has already been used.'
        : 'This link is not valid.'
    throw new ApiError(400, message)
  }

  /* Reject the weak password BEFORE consuming the token, so a user who mistypes
     is not left holding a spent link and locked out. */
  try {
    await usersRepo.setPassword(state.user.id, password)
  } catch (err) {
    throw new ApiError(400, (err as Error).message)
  }

  /* Consume only after the password actually changed. The conditional update
     inside consumeToken is what settles two requests racing the same link. */
  const consumed = await consumeToken(state.row.id)
  if (!consumed) throw new ApiError(400, 'This link has already been used.')

  if (name && state.row.kind === 'setup') {
    await usersRepo.setName(state.user.id, name).catch(() => { /* name is optional */ })
  }

  /*
    Every existing session dies. On a recovery the whole premise is that someone
    else may hold the old password, and any session they opened with it must go
    with it.
  */
  await revokeAllSessions(state.user.id)

  res.json({
    reset: true,
    email: state.user.email,
    message: state.row.kind === 'setup'
      ? 'Your Tile Theory account is ready.'
      : 'Your password has been changed.',
  })
}))

/* ================================================================
   Administrator account management
   ================================================================ */

/** Every live session across all accounts. */
authRouter.get('/all-sessions', requireAdmin, route(async (_req, res) => {
  res.json(await listAllSessions())
}))

/** Revoke one session belonging to anyone. */
authRouter.delete('/all-sessions/:id', requireAdmin, route(async (req, res) => {
  const ok = await adminRevokeSession(param(req, 'id'))
  if (!ok) throw notFound('Session not found or already revoked')
  res.json({ revoked: true })
}))

/** Sign one account out of every device. */
authRouter.post('/users/:id/revoke-sessions', requireAdmin, route(async (req, res) => {
  const id = param(req, 'id')
  if (!await usersRepo.findById(id)) throw notFound('Account not found')
  const n = await revokeAllSessions(id)
  res.json({ revoked: n })
}))

/** Sign MYSELF out everywhere except the device I am holding. */
authRouter.post('/sessions/revoke-others', requireAuth, route(async (req, res) => {
  const n = await revokeOtherSessions(req.user!.id, req.authToken!)
  res.json({ revoked: n })
}))

/** Counts for the admin overview — derived, never hardcoded. */
authRouter.get('/stats', requireAdmin, route(async (_req, res) => {
  const [u, s] = await Promise.all([usersRepo.userStats(), sessionStats()])
  res.json({ users: u, sessions: s })
}))
