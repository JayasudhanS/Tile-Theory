import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser, findByEmail } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  Account management. Logins are made by an Admin — there is no public sign-up,
  no invitation by email and no self-service recovery.

  The security properties asserted here are the ones that would be invisible if
  they broke: that nobody can make an account for themselves, that a password
  is never returned, and that the last administrator cannot lock everybody out
  of the catalogue.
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
    expect((await request(app).post('/api/auth/users').set(asOwner())
      .send({ name: 'X', email: uniqueEmail(), password: PASSWORD, role: 'owner' })).status).toBe(403)
  })

  it('admits an admin', async () => {
    expect((await request(app).get('/api/auth/users').set(asAdmin())).status).toBe(200)
    expect((await request(app).get('/api/auth/stats').set(asAdmin())).status).toBe(200)
  })
})

describe('an Admin creates every login', () => {
  it('makes an Admin or a Sales person with the password the Admin chose', async () => {
    for (const role of ['owner', 'admin'] as const) {
      const email = uniqueEmail(`made-${role}`)
      const res = await request(app).post('/api/auth/users').set(asAdmin())
        .send({ name: `Made ${role}`, email, password: PASSWORD, role })
      expect(res.status).toBe(201)
      expect(res.body.role).toBe(role)
      cleanup.push(res.body.id)
      /* Never a password or a hash in the answer. */
      expect(JSON.stringify(res.body)).not.toContain(PASSWORD)
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|scrypt/)
      /* And they can sign in with it straight away. */
      expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(200)
    }
  })

  it('needs a name, a role and a strong enough password', async () => {
    expect((await request(app).post('/api/auth/users').set(asAdmin())
      .send({ email: uniqueEmail(), password: PASSWORD, role: 'owner' })).status).toBe(400)
    expect((await request(app).post('/api/auth/users').set(asAdmin())
      .send({ name: 'No role', email: uniqueEmail(), password: PASSWORD })).status).toBe(400)
    expect((await request(app).post('/api/auth/users').set(asAdmin())
      .send({ name: 'Weak', email: uniqueEmail(), password: 'short', role: 'owner' })).status).toBe(400)
    expect((await request(app).post('/api/auth/users').set(asAdmin())
      .send({ name: 'Bad role', email: uniqueEmail(), password: PASSWORD, role: 'superuser' })).status).toBe(400)
  })

  it('refuses a duplicate username', async () => {
    const email = uniqueEmail('dupe')
    const first = await request(app).post('/api/auth/users').set(asAdmin())
      .send({ name: 'First', email, password: PASSWORD, role: 'owner' })
    cleanup.push(first.body.id)
    expect((await request(app).post('/api/auth/users').set(asAdmin())
      .send({ name: 'Second', email, password: PASSWORD, role: 'owner' })).status).toBe(400)
  })

  it('lets an Admin set a new password, signing the person out everywhere', async () => {
    const email = uniqueEmail('newpw')
    const user = await createUser({ email, password: PASSWORD, name: 'Forgot', role: 'owner' })
    cleanup.push(user.id)
    const old = (await createSession(user.id, 'ipad')).token
    const NEW = 'another-perfectly-good-passphrase'

    expect((await request(app).patch(`/api/auth/users/${user.id}`).set(asAdmin()).send({ password: NEW })).status).toBe(200)
    expect((await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${old}` })).status).toBe(401)
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401)
    expect((await request(app).post('/api/auth/login').send({ email, password: NEW })).status).toBe(200)
  })
})

describe('no way in without an Admin', () => {
  it('has no public sign-up, invitation or self-service recovery', async () => {
    expect((await request(app).post('/api/auth/signup')
      .send({ name: 'Me', email: uniqueEmail(), password: PASSWORD })).status).toBe(404)
    expect((await request(app).post('/api/auth/users/invite').set(asAdmin())
      .send({ name: 'X', email: uniqueEmail(), role: 'owner' })).status).toBe(404)
    expect((await request(app).post('/api/auth/forgot-password').send({ email: uniqueEmail() })).status).toBe(404)
  })

  it('a request left over from the old sign-up cannot sign in, and is cleared at boot', async () => {
    const email = uniqueEmail('pending')
    const user = await createUser({ email, password: PASSWORD, name: 'Waiting', role: 'owner', status: 'pending' })
    cleanup.push(user.id)
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401)

    const { clearPendingRequests } = await import('../src/db/upkeep.js')
    expect(await clearPendingRequests()).toBeGreaterThanOrEqual(1)
    expect(await findByEmail(email)).toBeUndefined()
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
