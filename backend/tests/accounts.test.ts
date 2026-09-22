import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser, findByEmail } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  Account management, recovery and invitation.

  The security properties asserted here are the ones that would be invisible if
  they broke: that failures do not reveal which emails have accounts, that a
  reset link works exactly once, and that the last administrator cannot lock
  everybody out of the catalogue.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
const uniqueEmail = (p = 'acct') => `${p}-${Date.now()}-${Math.random().toString(16).slice(2)}@hybrid.test`

let adminId: string
let adminToken: string
let ownerId: string
let ownerToken: string
const cleanup: string[] = []

const asAdmin = () => ({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test change' })
const asOwner = () => ({ Authorization: `Bearer ${ownerToken}` })

beforeAll(async () => {
  /* A second admin exists throughout, so the last-admin guard never blocks the
     ordinary cases and only fires in the test that is actually about it. */
  const keeper = await createUser({ email: uniqueEmail('keeper'), password: PASSWORD, name: 'Keeper', role: 'admin' })
  cleanup.push(keeper.id)

  const admin = await createUser({ email: uniqueEmail('admin'), password: PASSWORD, name: 'Admin', role: 'admin' })
  adminId = admin.id
  adminToken = (await createSession(admin.id, 'vitest')).token
  cleanup.push(adminId)

  const owner = await createUser({ email: uniqueEmail('owner'), password: PASSWORD, name: 'Owner', role: 'owner' })
  ownerId = owner.id
  ownerToken = (await createSession(owner.id, 'vitest')).token
  cleanup.push(ownerId)
})

afterAll(async () => {
  for (const id of cleanup) await deleteUser(id).catch(() => {})
})

describe('authorization', () => {
  it('refuses an anonymous caller', async () => {
    expect((await request(app).get('/api/auth/users')).status).toBe(401)
    expect((await request(app).get('/api/auth/stats')).status).toBe(401)
    expect((await request(app).get('/api/auth/all-sessions')).status).toBe(401)
  })

  it('refuses an OWNER — a signed-in non-admin is not an admin', async () => {
    expect((await request(app).get('/api/auth/users').set(asOwner())).status).toBe(403)
    expect((await request(app).get('/api/auth/stats').set(asOwner())).status).toBe(403)
    expect((await request(app).post('/api/auth/users/invite').set(asOwner())
      .send({ name: 'X', email: uniqueEmail(), role: 'owner' })).status).toBe(403)
  })

  it('admits an admin', async () => {
    expect((await request(app).get('/api/auth/users').set(asAdmin())).status).toBe(200)
    expect((await request(app).get('/api/auth/stats').set(asAdmin())).status).toBe(200)
  })
})

describe('invitation', () => {
  it('creates an account with no password and returns a one-time setup link', async () => {
    const email = uniqueEmail('invited')
    const res = await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'Invited Person', email, role: 'owner' })

    expect(res.status).toBe(201)
    expect(res.body.user.email).toBe(email.toLowerCase())
    expect(res.body.user.role).toBe('owner')
    /* No provider is configured, so the link comes back for the admin to relay
       — and `delivered` says so rather than claiming an email was sent. */
    expect(res.body.delivered).toBe(false)
    expect(res.body.setupLink).toContain('#/setup?token=')

    const created = await findByEmail(email)
    cleanup.push(created!.id)
  })

  it('never returns a password or a hash', async () => {
    const res = await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'No Secrets', email: uniqueEmail('nosecret'), role: 'owner' })
    const body = JSON.stringify(res.body)
    expect(body).not.toContain('passwordHash')
    expect(body).not.toContain('password_hash')
    expect(body).not.toContain('scrypt')
    cleanup.push((await findByEmail(res.body.user.email))!.id)
  })

  it('an invited account cannot be signed into before setup', async () => {
    const email = uniqueEmail('presetup')
    await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'Pre Setup', email, role: 'owner' })
    cleanup.push((await findByEmail(email))!.id)

    /* The placeholder hash is unusable by construction — no password produces it. */
    for (const guess of ['', 'password', PASSWORD]) {
      const res = await request(app).post('/api/auth/login').send({ email, password: guess })
      expect(res.status).toBeGreaterThanOrEqual(400)
    }
  })

  it('rejects a duplicate email', async () => {
    const email = uniqueEmail('dupe')
    await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'First', email, role: 'owner' })
    cleanup.push((await findByEmail(email))!.id)

    const second = await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'Second', email, role: 'owner' })
    expect(second.status).toBe(409)
  })

  it('rejects an invalid role rather than storing it', async () => {
    const res = await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'Bad Role', email: uniqueEmail(), role: 'superuser' })
    expect(res.status).toBe(400)
  })

  it('rejects a missing name or a malformed email', async () => {
    expect((await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: '', email: uniqueEmail(), role: 'owner' })).status).toBe(400)
    expect((await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'X', email: 'not-an-email', role: 'owner' })).status).toBe(400)
  })
})

describe('first-time setup', () => {
  it('lets the invited person set their own password, once', async () => {
    const email = uniqueEmail('setup')
    const invite = await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'Setup Person', email, role: 'owner' })
    cleanup.push((await findByEmail(email))!.id)

    const token = new URL(invite.body.setupLink.replace('/#/', '/')).searchParams.get('token')!

    /* The page can ask what the link is for before anything is typed. */
    const peek = await request(app).get(`/api/auth/reset/${encodeURIComponent(token)}`)
    expect(peek.body).toMatchObject({ valid: true, kind: 'setup', email: email.toLowerCase() })

    const done = await request(app).post('/api/auth/reset-password')
      .send({ token, password: PASSWORD, name: 'Corrected Name' })
    expect(done.status).toBe(200)

    /* And now — and only now — they can sign in. */
    const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD })
    expect(login.status).toBe(200)
    expect(login.body.user.name).toBe('Corrected Name')

    /* The link is spent. */
    const replay = await request(app).post('/api/auth/reset-password')
      .send({ token, password: 'another-perfectly-fine-passphrase' })
    expect(replay.status).toBe(400)
  })
})

describe('forgot password', () => {
  it('answers identically for a real account and an unknown one', async () => {
    /*
      The whole security property. If these two differ in status, wording or
      shape, the endpoint becomes a way to test which email addresses have
      HYBRID accounts.
    */
    const known = await createUser({
      email: uniqueEmail('exists'), password: PASSWORD, name: 'Exists', role: 'owner',
    })
    cleanup.push(known.id)

    const forReal = await request(app).post('/api/auth/forgot-password').send({ email: known.email })
    const forNobody = await request(app).post('/api/auth/forgot-password')
      .send({ email: uniqueEmail('nobody') })

    expect(forReal.status).toBe(forNobody.status)
    expect(forReal.body).toEqual(forNobody.body)

    /* …and behind that identical answer, a token was issued only for the real
       account — proving the endpoint did its job rather than doing nothing. */
    const { liveTokenCount } = await import('../src/auth/resetTokens.js')
    expect(await liveTokenCount(known.id)).toBe(1)
  })

  it('never returns the reset link to an unauthenticated caller', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: uniqueEmail() })
    const body = JSON.stringify(res.body)
    expect(body).not.toContain('token=')
    expect(body).not.toContain('#/reset')
    expect(res.body.resetLink).toBeUndefined()
  })
})

describe('admin-initiated reset', () => {
  it('issues a link, revokes sessions, and never reveals a password', async () => {
    const email = uniqueEmail('resetme')
    const user = await createUser({ email, password: PASSWORD, name: 'Reset Me', role: 'owner' })
    cleanup.push(user.id)
    const theirToken = (await createSession(user.id, 'their ipad')).token

    const res = await request(app).post(`/api/auth/users/${user.id}/reset-password`).set(asAdmin())
    expect(res.status).toBe(200)
    expect(res.body.resetLink).toContain('#/reset?token=')
    expect(JSON.stringify(res.body)).not.toContain('scrypt')

    /* A security reset must not leave the old session alive. */
    const stillValid = await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${theirToken}` })
    expect(stillValid.status).toBe(401)

    const token = new URL(res.body.resetLink.replace('/#/', '/')).searchParams.get('token')!
    const NEW = 'a-brand-new-reasonable-passphrase'
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: NEW })).status).toBe(200)

    /* Old password dead, new password live. */
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401)
    expect((await request(app).post('/api/auth/login').send({ email, password: NEW })).status).toBe(200)
  })

  it('retires an older unused link when a new one is issued', async () => {
    const user = await createUser({ email: uniqueEmail('twolinks'), password: PASSWORD, name: 'Two Links', role: 'owner' })
    cleanup.push(user.id)

    const first = await request(app).post(`/api/auth/users/${user.id}/reset-password`).set(asAdmin())
    const second = await request(app).post(`/api/auth/users/${user.id}/reset-password`).set(asAdmin())

    const t1 = new URL(first.body.resetLink.replace('/#/', '/')).searchParams.get('token')!
    const t2 = new URL(second.body.resetLink.replace('/#/', '/')).searchParams.get('token')!

    /* Two live keys to one account is one too many. */
    expect((await request(app).get(`/api/auth/reset/${encodeURIComponent(t1)}`)).body.valid).toBe(false)
    expect((await request(app).get(`/api/auth/reset/${encodeURIComponent(t2)}`)).body.valid).toBe(true)
  })

  it('rejects a made-up token', async () => {
    expect((await request(app).get('/api/auth/reset/not-a-real-token-at-all')).body.valid).toBe(false)
    expect((await request(app).post('/api/auth/reset-password')
      .send({ token: 'x'.repeat(40), password: PASSWORD })).status).toBe(400)
  })
})

describe('editing a user', () => {
  it('can change name and email — previously not possible at all', async () => {
    const user = await createUser({ email: uniqueEmail('edit'), password: PASSWORD, name: 'Before', role: 'owner' })
    cleanup.push(user.id)

    const newEmail = uniqueEmail('after')
    const res = await request(app).patch(`/api/auth/users/${user.id}`).set(asAdmin())
      .send({ name: 'After', email: newEmail })

    expect(res.status).toBe(200)
    expect(res.body.name).toBe('After')
    expect(res.body.email).toBe(newEmail.toLowerCase())
  })

  it('refuses an email already used by another account', async () => {
    const a = await createUser({ email: uniqueEmail('clash-a'), password: PASSWORD, name: 'A', role: 'owner' })
    const b = await createUser({ email: uniqueEmail('clash-b'), password: PASSWORD, name: 'B', role: 'owner' })
    cleanup.push(a.id, b.id)

    const res = await request(app).patch(`/api/auth/users/${b.id}`).set(asAdmin()).send({ email: a.email })
    expect(res.status).toBe(400)
  })
})

describe('disabling', () => {
  it('stops future logins and kills live sessions', async () => {
    const email = uniqueEmail('disable')
    const user = await createUser({ email, password: PASSWORD, name: 'Disable Me', role: 'owner' })
    cleanup.push(user.id)
    const theirToken = (await createSession(user.id, 'ipad')).token

    await request(app).patch(`/api/auth/users/${user.id}`).set(asAdmin()).send({ disabled: true })

    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401)
    expect((await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${theirToken}` })).status).toBe(401)

    /* And re-enabling restores access. */
    await request(app).patch(`/api/auth/users/${user.id}`).set(asAdmin()).send({ disabled: false })
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(200)
  })

  it('a disabled account cannot recover its way back in', async () => {
    const email = uniqueEmail('disabled-forgot')
    const user = await createUser({ email, password: PASSWORD, name: 'D', role: 'owner' })
    cleanup.push(user.id)
    await request(app).patch(`/api/auth/users/${user.id}`).set(asAdmin()).send({ disabled: true })

    /* Same generic answer, but no token is issued — recovering into an account
       somebody deliberately switched off would defeat disabling it. */
    const res = await request(app).post('/api/auth/forgot-password').send({ email })
    expect(res.status).toBe(200)
    const { liveTokenCount } = await import('../src/auth/resetTokens.js')
    expect(await liveTokenCount(user.id)).toBe(0)
  })
})

describe('last administrator', () => {
  it('cannot be demoted, disabled or deleted', async () => {
    /* Isolate: disable every other admin so exactly one remains. */
    const all = await request(app).get('/api/auth/users').set(asAdmin())
    const others = all.body.filter((u: { id: string; role: string; disabledAt: string | null }) =>
      u.role === 'admin' && u.id !== adminId && !u.disabledAt)
    for (const o of others) {
      await request(app).patch(`/api/auth/users/${o.id}`).set(asAdmin()).send({ disabled: true })
    }

    try {
      expect((await request(app).patch(`/api/auth/users/${adminId}`).set(asAdmin())
        .send({ role: 'owner' })).status).toBe(409)
      expect((await request(app).patch(`/api/auth/users/${adminId}`).set(asAdmin())
        .send({ disabled: true })).status).toBe(409)
      expect((await request(app).delete(`/api/auth/users/${adminId}`).set(asAdmin())).status).toBe(409)
    } finally {
      for (const o of others) {
        await request(app).patch(`/api/auth/users/${o.id}`).set(asAdmin()).send({ disabled: false })
      }
    }
  })
})

describe('sessions', () => {
  it('lists live sessions without ever exposing a token', async () => {
    const res = await request(app).get('/api/auth/all-sessions').set(asAdmin())
    expect(res.status).toBe(200)
    const body = JSON.stringify(res.body)
    expect(body).not.toContain('tokenHash')
    expect(body).not.toContain('token_hash')
    expect(body).not.toContain(adminToken)
  })

  it('revoking one session stops exactly that session', async () => {
    const user = await createUser({ email: uniqueEmail('sess'), password: PASSWORD, name: 'S', role: 'owner' })
    cleanup.push(user.id)
    const a = (await createSession(user.id, 'ipad A')).token
    const b = (await createSession(user.id, 'ipad B')).token

    const list = await request(app).get('/api/auth/all-sessions').set(asAdmin())
    const mine = list.body.filter((s: { userId: string }) => s.userId === user.id)
    expect(mine.length).toBeGreaterThanOrEqual(2)

    /*
      Identify which token belongs to the session about to be revoked, so the
      assertion can be exact: that one dies and the other does not. Checking
      only "at least one survived" would pass even if revoke did nothing.
    */
    const alive = async (t: string) =>
      (await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${t}` })).status === 200
    expect(await alive(a)).toBe(true)
    expect(await alive(b)).toBe(true)

    const target = mine.find((s: { deviceLabel: string }) => s.deviceLabel === 'ipad A')
    expect(target, 'could not find the session to revoke').toBeTruthy()
    await request(app).delete(`/api/auth/all-sessions/${target.id}`).set(asAdmin())

    expect(await alive(a), 'the revoked session should be dead').toBe(false)
    expect(await alive(b), 'the other session should be untouched').toBe(true)
  })

  it('signs one account out of every device', async () => {
    const user = await createUser({ email: uniqueEmail('revokeall'), password: PASSWORD, name: 'R', role: 'owner' })
    cleanup.push(user.id)
    const t1 = (await createSession(user.id, 'a')).token
    const t2 = (await createSession(user.id, 'b')).token

    await request(app).post(`/api/auth/users/${user.id}/revoke-sessions`).set(asAdmin())

    for (const t of [t1, t2]) {
      expect((await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${t}` })).status).toBe(401)
    }
  })

  it('“sign out my other devices” keeps the device asking', async () => {
    const user = await createUser({ email: uniqueEmail('others'), password: PASSWORD, name: 'O', role: 'owner' })
    cleanup.push(user.id)
    const here = (await createSession(user.id, 'this ipad')).token
    const elsewhere = (await createSession(user.id, 'other ipad')).token

    const res = await request(app).post('/api/auth/sessions/revoke-others')
      .set({ Authorization: `Bearer ${here}` })
    expect(res.status).toBe(200)

    /* The whole point: revoking "others" must not lock out the caller. */
    expect((await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${here}` })).status).toBe(200)
    expect((await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${elsewhere}` })).status).toBe(401)
  })
})

describe('overview statistics', () => {
  it('are derived, not invented', async () => {
    const stats = await request(app).get('/api/auth/stats').set(asAdmin())
    const users = await request(app).get('/api/auth/users').set(asAdmin())

    expect(stats.body.users.total).toBe(users.body.length)
    expect(stats.body.users.admins + stats.body.users.owners).toBe(users.body.length)
    expect(stats.body.sessions.active).toBeGreaterThanOrEqual(1)
  })
})

describe('public sign-up', () => {
  /*
    Open registration is rate limited to 5 accounts per hour per IP. Every test
    here arrives from the same address, so the bucket is cleared between them —
    otherwise the limiter (working correctly) would fail the later cases and
    make the suite order-dependent. The limit itself is asserted below.
  */
  beforeEach(async () => {
    const { clearRateLimit } = await import('../src/auth/rateLimit.js')
    for (const ip of ['::ffff:127.0.0.1', '127.0.0.1', '::1', 'unknown']) {
      clearRateLimit('signup:ip:' + ip)
    }
  })

  it('rate limits mass account creation from one address', async () => {
    const made: string[] = []
    let limited = false
    for (let i = 0; i < 7; i++) {
      const email = uniqueEmail('flood')
      const res = await request(app).post('/api/auth/signup')
        .send({ name: 'Flood', email, password: PASSWORD })
      if (res.status === 429) { limited = true; break }
      if (res.status === 201 || res.status === 202) made.push(email)
    }
    for (const e of made) {
      const u = await findByEmail(e)
      if (u) cleanup.push(u.id)
    }
    expect(limited, 'signup was not rate limited').toBe(true)
  })

  it('makes a REQUEST that waits for an admin, then signs in once approved', async () => {
    const email = uniqueEmail('signup')
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'New Person', email, password: PASSWORD })

    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ pending: true, user: { email: email.toLowerCase() } })
    expect(res.body.token).toBeUndefined()
    const id = (await findByEmail(email))!.id
    cleanup.push(id)

    /* The right password is not enough yet — and it says why. */
    const early = await request(app).post('/api/auth/login').send({ email, password: PASSWORD })
    expect(early.status).toBe(403)
    expect(early.body.error).toMatch(/waiting for an admin/i)
    /* A wrong password still gets the ordinary answer, revealing nothing. */
    expect((await request(app).post('/api/auth/login').send({ email, password: 'wrong-password-here' })).status).toBe(401)

    const approved = await request(app).post(`/api/auth/users/${id}/approve`).set(asAdmin()).send({ role: 'owner' })
    expect(approved.status).toBe(200)
    expect(approved.body.role).toBe('owner')
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(200)
  })

  it('declines a request only with a reason, and the person can ask again', async () => {
    const email = uniqueEmail('decline')
    await request(app).post('/api/auth/signup').send({ name: 'Declined', email, password: PASSWORD })
    const id = (await findByEmail(email))!.id

    const noReason = await request(app).post(`/api/auth/users/${id}/decline`)
      .set({ Authorization: `Bearer ${adminToken}` })
    expect(noReason.status).toBe(400)
    expect(noReason.body.error).toMatch(/say why/i)

    expect((await request(app).post(`/api/auth/users/${id}/decline`).set(asAdmin())).status).toBe(200)
    expect(await findByEmail(email)).toBeUndefined()
  })

  it('never takes the role from the request — the approving admin decides it', async () => {
    const asked = await request(app).post('/api/auth/signup')
      .send({ name: 'Asks', email: uniqueEmail('asks'), password: PASSWORD, role: 'admin' })
    expect(asked.status).toBe(202)
    const row = (await findByEmail(asked.body.user.email))!
    cleanup.push(row.id)
    /* Asking to be an admin made a pending ordinary request. */
    expect(row).toMatchObject({ role: 'owner', status: 'pending' })
  })

  it('enforces password strength and rejects a duplicate email', async () => {
    const email = uniqueEmail('dup-signup')
    await request(app).post('/api/auth/signup').send({ name: 'First', email, password: PASSWORD })
    cleanup.push((await findByEmail(email))!.id)

    expect((await request(app).post('/api/auth/signup')
      .send({ name: 'Weak', email: uniqueEmail(), password: 'abc' })).status).toBe(400)
    expect((await request(app).post('/api/auth/signup')
      .send({ name: 'Again', email, password: PASSWORD })).status).toBe(409)
  })

  it('never returns a hash', async () => {
    const email = uniqueEmail('nohash')
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'No Hash', email, password: PASSWORD })
    expect(JSON.stringify(res.body)).not.toContain('scrypt')
    cleanup.push((await findByEmail(email))!.id)
  })
})

describe('documents — brochures and videos', () => {
  const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 0x20)])
  const MP4 = Buffer.concat([
    Buffer.from([0, 0, 0, 24]), Buffer.from('ftyp'), Buffer.from('isom'),
    Buffer.alloc(64, 7),
  ])

  it('identifies the file by CONTENT, not by name or content-type', async () => {
    /* A .pdf that is really something else must be refused rather than stored
       and later served to a client's phone with a PDF content type. */
    const res = await request(app).post('/api/assets/doc/catalogue')
      .set(asAdmin())
      .attach('file', Buffer.from('not a pdf at all'), { filename: 'real.pdf', contentType: 'application/pdf' })
    expect(res.status).toBe(400)
    expect(res.body.error).toContain('Use a PDF')
  })

  it('refuses a PDF offered as a video', async () => {
    const res = await request(app).post('/api/assets/doc/video')
      .set(asAdmin())
      .attach('file', PDF, { filename: 'clip.mp4', contentType: 'video/mp4' })
    expect(res.status).toBe(400)
  })

  it('accepts a real PDF and serves the uploaded bytes back', async () => {
    const targets = await request(app).get('/api/assets/targets').set(asAdmin())
    const cat = targets.body.catalogues[0]

    const up = await request(app).post('/api/assets/doc/catalogue')
      .set(asAdmin()).attach('file', PDF, { filename: 'b.pdf', contentType: 'application/pdf' })
    expect(up.status).toBe(201)

    await request(app).put(`/api/assets/attach/catalogues/${cat.id}/file`)
      .set(asAdmin()).send({ storageKey: up.body.storageKey })

    /* The point of the whole feature: an uploaded brochure must WIN over the
       generated one, or the upload is stored and never seen. */
    const served = await request(app).get(`/api/catalogues/${cat.id}/file`)
      .buffer().parse((r, cb) => {
        const chunks: Buffer[] = []
        r.on('data', (c: Buffer) => chunks.push(c))
        r.on('end', () => cb(null, Buffer.concat(chunks)))
      })
    expect(served.status).toBe(200)
    expect(served.body.length).toBe(PDF.length)

    /* Detaching restores the generated brochure rather than 404ing. */
    await request(app).put(`/api/assets/attach/catalogues/${cat.id}/file`)
      .set(asAdmin()).send({ storageKey: null })
    expect((await request(app).get(`/api/catalogues/${cat.id}/file`)).status).toBe(200)
    await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())
  })

  it('accepts a video and plays it back from storage', async () => {
    const targets = await request(app).get('/api/assets/targets').set(asAdmin())
    const vid = targets.body.videos[0]
    const before = vid.placeholder

    const up = await request(app).post('/api/assets/doc/video')
      .set(asAdmin()).attach('file', MP4, { filename: 'v.mp4', contentType: 'video/mp4' })
    expect(up.status).toBe(201)

    await request(app).put(`/api/assets/attach/videos/${vid.id}/file`)
      .set(asAdmin()).send({ storageKey: up.body.storageKey })

    const played = await request(app).get(`/api/videos/${vid.id}/file`)
    expect(played.status).toBe(200)
    expect(played.headers['content-type']).toContain('mp4')

    /* Restore the seeded placeholder — detaching stores '' and would otherwise
       lose the filename the seed expects. */
    await request(app).put(`/api/assets/attach/videos/${vid.id}/file`)
      .set(asAdmin()).send({ storageKey: before })
    await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())
  })

  it('lists every target with its current state', async () => {
    const res = await request(app).get('/api/assets/targets').set(asAdmin())
    expect(res.status).toBe(200)
    for (const key of ['rooms', 'catalogues', 'videos']) {
      expect(Array.isArray(res.body[key]), `${key} missing`).toBe(true)
    }
    /* Mockups carry their words, so the admin can edit without a second call. */
    expect(res.body.rooms[0]).toHaveProperty('description')
  })

  it('refuses an owner', async () => {
    expect((await request(app).get('/api/assets/targets').set(asOwner())).status).toBe(403)
    expect((await request(app).post('/api/assets/doc/catalogue').set(asOwner())
      .attach('file', PDF, { filename: 'b.pdf' })).status).toBe(403)
  })
})

describe('deleting an asset', () => {
  const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 0x20)])

  it('removes the FILE, not just the row', async () => {
    /*
      The variant list used to name only image derivatives, so a brochure's
      file.pdf and a video's file.mp4 survived deletion. The row vanished and
      the bytes stayed on disk forever — invisible, because nothing referenced
      them and nothing listed them.
    */
    const up = await request(app).post('/api/assets/doc/catalogue')
      .set(asAdmin()).attach('file', PDF, { filename: 'gone.pdf', contentType: 'application/pdf' })
    expect(up.status).toBe(201)

    const { storage } = await import('../src/storage/index.js')
    const key = `${up.body.storageKey}/file.pdf`
    expect(await storage.get(key), 'file should exist after upload').not.toBeNull()

    expect((await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())).status).toBe(200)
    expect(await storage.get(key), 'file should be gone after delete').toBeNull()
  })

  it('refuses while a brochure is still using it', async () => {
    const targets = await request(app).get('/api/assets/targets').set(asAdmin())
    const cat = targets.body.catalogues[0]

    const up = await request(app).post('/api/assets/doc/catalogue')
      .set(asAdmin()).attach('file', PDF, { filename: 'inuse.pdf', contentType: 'application/pdf' })
    await request(app).put(`/api/assets/attach/catalogues/${cat.id}/file`)
      .set(asAdmin()).send({ storageKey: up.body.storageKey })

    /* Deleting this would leave a live brochure silently serving the generated
       fallback instead of the file someone deliberately supplied. */
    const blocked = await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())
    expect(blocked.status).toBe(409)

    /* Detached, it may go. */
    await request(app).put(`/api/assets/attach/catalogues/${cat.id}/file`)
      .set(asAdmin()).send({ storageKey: null })
    expect((await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())).status).toBe(200)
  })
})
