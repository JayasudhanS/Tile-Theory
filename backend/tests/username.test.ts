import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser, findByEmail } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  SIGNING IN WITH A USERNAME.

  HYBRID never had email VERIFICATION — no confirmation link, no verified flag,
  nothing gating a new account. What it had was a format rule, `z.string()
  .email()`, which forced a showroom to invent an address to make an account.

  These cover the rule that replaced it: a username is enough for signup, for
  login, and for an administrator creating an account directly — while the one
  path that genuinely posts a message still insists on somewhere to post it.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
const cleanup: string[] = []
const uniqueName = (p = 'user') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

afterAll(async () => { for (const id of cleanup) await deleteUser(id).catch(() => {}) })

/*
  A request to join waits for an admin, so these approve each account the way
  Admin → Users does. An admin exists first, or the very first signup would be
  made that admin instead.
*/
let adminToken = ''
beforeAll(async () => {
  const admin = await createUser({ email: uniqueName('approver'), password: PASSWORD, name: 'Approver', role: 'admin' })
  cleanup.push(admin.id)
  adminToken = (await createSession(admin.id, 'vitest')).token
})
async function approve(identifier: string) {
  const row = await findByEmail(identifier)
  cleanup.push(row!.id)
  await request(app).post(`/api/auth/users/${row!.id}/approve`).set({ Authorization: `Bearer ${adminToken}` }).send({})
}

describe('username sign-in', () => {
  it('creates an account from a bare username, with no address anywhere', async () => {
    const username = uniqueName('showroom')
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'Showroom Floor', email: username, password: PASSWORD })

    expect(res.status).toBe(202)
    expect(res.body.user.email).toBe(username)
    await approve(username)
  })

  it('signs that account back in with the username and password', async () => {
    const username = uniqueName('login')
    await request(app).post('/api/auth/signup')
      .send({ name: 'Login Test', email: username, password: PASSWORD })
    await approve(username)

    const res = await request(app).post('/api/auth/login')
      .send({ email: username, password: PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body.token).toBeTruthy()

    /* And the token it hands back is a working session. */
    const me = await request(app).get('/api/auth/me')
      .set({ Authorization: `Bearer ${res.body.token}` })
    expect(me.status).toBe(200)
    expect(me.body.user.email).toBe(username)
  })

  it('normalises case and whitespace, so the same person is the same account', async () => {
    const username = uniqueName('case')
    const made = await request(app).post('/api/auth/signup')
      .send({ name: 'Case Test', email: username.toUpperCase(), password: PASSWORD })
    expect(made.status).toBe(202)
    await approve(username)

    const res = await request(app).post('/api/auth/login')
      .send({ email: `  ${username.toUpperCase()}  `, password: PASSWORD })
    expect(res.status).toBe(200)
  })

  it('still accepts a full email address for anyone who prefers one', async () => {
    const email = `${uniqueName('mail')}@hybrid.test`
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'Mail Test', email, password: PASSWORD })
    expect(res.status).toBe(202)
    await approve(email)

    expect((await request(app).post('/api/auth/login')
      .send({ email, password: PASSWORD })).status).toBe(200)
  })

  it('refuses a username with a space or a slash', async () => {
    for (const bad of ['two words', 'has/slash', 'ab']) {
      const res = await request(app).post('/api/auth/signup')
        .send({ name: 'Bad', email: bad, password: PASSWORD })
      expect(res.status).toBe(400)
      expect(await findByEmail(bad)).toBeFalsy()
    }
  })

  it('keeps a real address compulsory where a message is actually sent', async () => {
    /* Recovery posts a link somewhere, so a username has no meaning here. The
       response is deliberately identical whether or not an account exists, so
       the assertion is on the FORMAT rejection, not on the account. */
    const res = await request(app).post('/api/auth/forgot-password')
      .send({ email: 'justausername' })
    expect(res.status).toBe(400)
  })
})
