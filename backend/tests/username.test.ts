import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser, findByEmail } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  SIGNING IN WITH A USERNAME.

  Tile Theory never had email VERIFICATION — no confirmation link, no verified flag,
  nothing gating a new account. What it had was a format rule, `z.string()
  .email()`, which forced a showroom to invent an address to make an account.

  These cover the rule that replaced it: a username is enough for an Admin
  making a login and for the person signing in with it.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
const cleanup: string[] = []
const uniqueName = (p = 'user') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

afterAll(async () => { for (const id of cleanup) await deleteUser(id).catch(() => {}) })

/* Logins are made by an Admin (Admin → Users), so these make them that way. */
let adminToken = ''
beforeAll(async () => {
  const admin = await createUser({ email: uniqueName('maker'), password: PASSWORD, name: 'Maker', role: 'admin' })
  cleanup.push(admin.id)
  adminToken = (await createSession(admin.id, 'vitest')).token
})
async function makeLogin(identifier: string, name = 'Login') {
  const res = await request(app).post('/api/auth/users')
    .set({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test' })
    .send({ name, email: identifier, password: PASSWORD, role: 'owner' })
  if (res.body?.id) cleanup.push(res.body.id)
  return res
}

describe('username sign-in', () => {
  it('creates an account from a bare username, with no address anywhere', async () => {
    const username = uniqueName('showroom')
    const res = await makeLogin(username, 'Showroom Floor')
    expect(res.status).toBe(201)
    expect(res.body.email).toBe(username)
  })

  it('signs that account back in with the username and password', async () => {
    const username = uniqueName('login')
    await makeLogin(username)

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
    expect((await makeLogin(username.toUpperCase(), 'Case Test')).status).toBe(201)

    const res = await request(app).post('/api/auth/login')
      .send({ email: `  ${username.toUpperCase()}  `, password: PASSWORD })
    expect(res.status).toBe(200)
  })

  it('still accepts a full email address for anyone who prefers one', async () => {
    const email = `${uniqueName('mail')}@hybrid.test`
    expect((await makeLogin(email, 'Mail Test')).status).toBe(201)
    expect((await request(app).post('/api/auth/login')
      .send({ email, password: PASSWORD })).status).toBe(200)
  })

  it('refuses a username with a space or a slash', async () => {
    for (const bad of ['two words', 'has/slash', 'ab']) {
      const res = await makeLogin(bad, 'Bad')
      expect(res.status).toBe(400)
      expect(await findByEmail(bad)).toBeFalsy()
    }
  })
})
