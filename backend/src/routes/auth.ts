import { Router } from 'express'
import { z } from 'zod'
import { route, param, parseBody, ApiError, notFound } from '../http.js'
import { verifyPassword } from '../auth/passwords.js'
import * as usersRepo from '../auth/users.js'
import {
  createSession, revokeSession, revokeAllSessions,
  listSessions, revokeSessionById, publicUser,
  listAllSessions, adminRevokeSession, revokeOtherSessions, sessionStats,
} from '../auth/sessions.js'
import { issueToken, inspectToken, consumeToken } from '../auth/resetTokens.js'
import { mailer } from '../auth/mailer.js'
import { requireAuth, requireAdmin } from '../auth/middleware.js'
import { rateLimit, clearRateLimit } from '../auth/rateLimit.js'
import { record, requireReason, diff } from '../activity.js'

/*
  Sign-in and account management for showroom staff.
  No client logins exist anywhere in HYBRID (spec §23).
*/

export const authRouter = Router()

/*
  AN IDENTIFIER, NOT AN EMAIL ADDRESS.

  Signing in required `z.string().email()`, so a showroom had to invent an
  address to make an account — there was never any email VERIFICATION in
  HYBRID (no confirmation link, no verified flag, nothing gating a new account),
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

  /* Said only AFTER the password matched, so it reveals nothing to a guesser. */
  if (user.status === 'pending') {
    throw new ApiError(403, 'Your request to join is waiting for an admin to approve it.')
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

const createUserSchema = z.object({
  /* An admin setting a password directly needs no address either. INVITE is
     the endpoint that does, because an invitation is an email. */
  email: identifier,
  password: z.string().min(1).max(200),
  name: z.string().max(120).optional(),
  role: z.enum(['owner', 'admin']).optional(),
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
    entityName: `${user.name} (${user.email}) · ${user.role === 'admin' ? 'Admin' : 'User'}`,
  })
  res.status(201).json(publicUser(user))
}))

/*
  A REQUEST TO JOIN — approved, with the role decided now, or declined.

  Declining deletes the request: a declined person has no account, and can ask
  again. The reason is required, and kept in Activity, so the next admin knows
  why that name was turned away.
*/
const approveSchema = z.object({ role: z.enum(['owner', 'admin']).default('owner') })

authRouter.post('/users/:id/approve', requireAdmin, route(async (req, res) => {
  const id = param(req, 'id')
  const { role } = parseBody(approveSchema, req.body ?? {})
  const target = await usersRepo.findById(id)
  if (!target) throw notFound('That request is gone — someone may have handled it already.')
  if (target.status !== 'pending') throw new ApiError(409, `${target.name} is already approved.`)
  await usersRepo.approveUser(id, role ?? 'owner')
  await record(req, {
    action: 'approved', entityType: 'account', entityId: id,
    entityName: `${target.name} (${target.email}) · as ${role === 'admin' ? 'Admin' : 'User'}`,
  })
  res.json(publicUser((await usersRepo.findById(id))!))
}))

authRouter.post('/users/:id/decline', requireAdmin, route(async (req, res) => {
  const id = param(req, 'id')
  const reason = requireReason(req, 'declining this request')
  const target = await usersRepo.findById(id)
  if (!target) throw notFound('That request is gone — someone may have handled it already.')
  if (target.status !== 'pending') throw new ApiError(409, `${target.name} is already an approved account.`)
  await usersRepo.deleteUser(id)
  await record(req, {
    action: 'declined', entityType: 'account', entityId: id,
    entityName: `${target.name} (${target.email})`, reason,
  })
  res.json({ declined: true })
}))

const updateUserSchema = z.object({
  /* Name and email were previously not editable at all — an administrator
     could change a role but not correct a typo in the address someone signs
     in with. */
  name: z.string().min(1, 'A name is required.').max(120).optional(),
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
    { name: target.name, username: target.email, role: target.role, disabled: Boolean(target.disabledAt) },
    { name: after.name, username: after.email, role: after.role, disabled: Boolean(after.disabledAt) },
    ['name', 'username', 'role', 'disabled'],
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
  THIS ONE STILL NEEDS A REAL ADDRESS, and it is the only sign-in path that
  does: recovery works by sending a link somewhere. An account whose identifier
  is a plain username cannot use it — an administrator resets that password
  instead, from Admin → Users.
*/
const emailOnlySchema = z.object({
  email: z.string().email('Enter a valid email address.').max(200),
})

/*
  ALWAYS THE SAME ANSWER, whether or not the account exists.

  Anything else — different wording, a different status, or a measurably
  different response time — turns this endpoint into a way to test which email
  addresses have HYBRID accounts. Rate limited per email and per IP for the
  same reason login is.
*/
authRouter.post('/forgot-password', route(async (req, res) => {
  const { email } = parseBody(emailOnlySchema, req.body)

  const ip = req.ip ?? 'unknown'
  const byEmail = rateLimit(`forgot:email:${email.toLowerCase()}`, 5, 15 * 60_000)
  const byIp = rateLimit(`forgot:ip:${ip}`, 20, 15 * 60_000)
  const limited = !byEmail.allowed ? byEmail : !byIp.allowed ? byIp : null
  if (limited) {
    res.set('Retry-After', String(limited.retryAfterSeconds))
    throw new ApiError(429, 'Too many requests. Try again shortly.')
  }

  const SAME_ANSWER = {
    sent: true,
    message: 'If an account exists for this email, instructions to reset the password are on their way.',
  }

  const user = await usersRepo.findByEmail(email)

  /* A disabled account is treated exactly like a missing one — recovering into
     an account someone deliberately switched off would defeat the point. */
  if (!user || user.disabledAt) {
    res.json(SAME_ANSWER)
    return
  }

  const issued = await issueToken(user.id, 'reset')
  const delivery = await mailer.sendPasswordReset({ email: user.email, name: user.name }, issued.token)

  /*
    The link is NEVER returned to this caller, even when no provider is
    configured — this endpoint is unauthenticated, so returning it would let
    anyone reset any account by asking. When delivery is not configured, the
    link is available to an ADMIN through the user-management route below.
  */
  void delivery
  res.json(SAME_ANSWER)
}))

/*
  What a reset page needs before the user types anything: is this link usable,
  and whose account is it for?

  Unlike login there is nothing to enumerate here — the caller already holds a
  256-bit secret — so saying "expired" rather than "invalid" costs nothing and
  saves them guessing why a link they were legitimately sent will not work.
*/
authRouter.get('/reset/:token', route(async (req, res) => {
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

authRouter.post('/reset-password', route(async (req, res) => {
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
      ? 'Your HYBRID account is ready.'
      : 'Your password has been changed.',
  })
}))

/* ================================================================
   Administrator account management
   ================================================================ */

const inviteSchema = z.object({
  name: z.string().min(1, 'A name is required.').max(120),
  email: z.string().email('Enter a valid email address.').max(200),
  role: z.enum(['owner', 'admin']),
})

/*
  Create an account by INVITATION — no password is chosen by the administrator.

  Deliberately not a public signup: HYBRID is an internal showroom tool, and an
  account is a key to a client-facing catalogue. The invited person sets their
  own password through a one-time link, so no credential ever travels through a
  chat message or gets written on a card and never changed.
*/
authRouter.post('/users/invite', requireAdmin, route(async (req, res) => {
  const input = parseBody(inviteSchema, req.body)

  let user
  try {
    user = await usersRepo.createInvitedUser(input)
  } catch (err) {
    throw new ApiError(409, (err as Error).message)
  }

  await record(req, {
    action: 'invited', entityType: 'account', entityId: user.id,
    entityName: `${user.name} (${user.email}) · ${user.role === 'admin' ? 'Admin' : 'User'}`,
  })
  const issued = await issueToken(user.id, 'setup')
  const delivery = await mailer.sendAccountInvitation(
    { email: user.email, name: user.name }, issued.token, req.user!.email,
  )

  res.status(201).json({
    user: publicUser(user),
    /*
      The link comes back ONLY when no provider carried it, so an administrator
      can pass it on themselves. This route is admin-only, which is what makes
      that acceptable here and not on /forgot-password.
    */
    delivered: delivery.delivered,
    /* Which driver handled it, so the admin screen can say why nothing was
       sent — "no provider configured" and "the provider refused it" need
       different words and different next steps. */
    driver: delivery.driver,
    setupLink: delivery.link,
    expiresAt: issued.expiresAt,
  })
}))

/*
  Administrator-initiated password reset.

  Does NOT reveal or set a password — there is no way to read one back out of
  the database, by design. It issues the same one-time link the user would get
  themselves, and drops their sessions, because an admin resetting a password
  is a security action and any session opened with the old one must not survive.
*/
authRouter.post('/users/:id/reset-password', requireAdmin, route(async (req, res) => {
  const id = param(req, 'id')
  const target = await usersRepo.findById(id)
  if (!target) throw notFound('Account not found')
  const reason = requireReason(req, "resetting this person's password")

  const issued = await issueToken(target.id, 'reset')
  const delivery = await mailer.sendPasswordReset(
    { email: target.email, name: target.name }, issued.token,
  )
  await revokeAllSessions(target.id)
  await record(req, {
    action: 'password-reset', entityType: 'account', entityId: id,
    entityName: `${target.name} (${target.email})`, reason,
  })

  res.json({
    delivered: delivery.delivered,
    driver: delivery.driver,
    resetLink: delivery.link,
    expiresAt: issued.expiresAt,
    sessionsRevoked: true,
  })
}))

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

/* ================================================================
   Public sign-up
   ================================================================

   A REQUEST TO JOIN. Anyone who can reach the app can ask for an account with
   a name, a username and a password; it waits, unable to sign in, until an
   admin approves it (as a User or an Admin) or declines it with a reason
   (Admin → Users). The one exception is the very first account on an empty
   system, which becomes the admin — there is nobody else to approve it.

   Three things are enforced here regardless, because they are not preferences:

   1. THE ROLE IS FORCED TO 'owner'. The request body is never consulted for it.
      Honouring a client-supplied role on a public endpoint would let anyone
      create an administrator and take the catalogue with them.

   2. RATE LIMITED PER IP. Without it, one script can fill the users table.

   3. PASSWORD STRENGTH IS ENFORCED by the same check every other path uses.

   Note the deliberate asymmetry with /login: signing up DOES report that an
   email is already registered. It has to — otherwise the person cannot tell a
   typo from an existing account. That reveals which addresses have accounts,
   which is the price of open registration and part of what was chosen.
*/

const signupSchema = z.object({
  name: z.string().min(1, 'Enter your name.').max(120),
  /* A username is enough. See the note on `identifier` above. */
  email: identifier,
  password: z.string().min(1, 'Choose a password.').max(200),
})

authRouter.post('/signup', route(async (req, res) => {
  const { name, email, password } = parseBody(signupSchema, req.body)

  const ip = req.ip ?? 'unknown'
  const byIp = rateLimit(`signup:ip:${ip}`, 5, 60 * 60_000)
  if (!byIp.allowed) {
    res.set('Retry-After', String(byIp.retryAfterSeconds))
    throw new ApiError(429, 'Too many accounts created from here. Try again later.')
  }

  /*
    A REQUEST, NOT AN ACCOUNT. The person chooses a username and password; an
    admin approves them in Admin → Users (as a User or an Admin) before they
    can sign in. The role is never taken from the request body.

    The one exception is a showroom with no admin who can sign in — the very
    first account — which becomes that admin, or nobody could ever approve
    anyone. (This replaced SIGNUP_GRANTS_ADMIN, under which every signup was
    an administrator straight away.)
  */
  const bootstrap = !(await usersRepo.hasActiveAdmin())

  let user
  try {
    user = await usersRepo.createUser({
      name, email, password,
      role: bootstrap ? 'admin' : 'owner',
      status: bootstrap ? 'active' : 'pending',
    })
  } catch (err) {
    const message = (err as Error).message.replace('An account with that email', 'An account with that username')
    /* A duplicate is the caller's problem to fix; a weak password is advice. */
    throw new ApiError(message.includes('already exists') ? 409 : 400, message)
  }

  if (!bootstrap) {
    await record(req, {
      action: 'requested', entityType: 'account', entityId: user.id,
      entityName: `${user.name} (${user.email})`,
    })
    res.status(202).json({ pending: true, user: { name: user.name, email: user.email } })
    return
  }

  /* The first admin is signed in straight away — there is nobody to wait for. */
  const { token, expiresAt } = await createSession(user.id, 'signed up')
  await usersRepo.recordLogin(user.id)
  res.status(201).json({ token, expiresAt, user: publicUser(user) })
}))
