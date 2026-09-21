import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser, findById } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  DELETE /api/auth/me — an owner closing their own account.

  The reference app offers this in red at the foot of the account menu
  (REFERENCE.md §9). It is irreversible, so what is asserted here is that it
  cannot happen by accident: no session, no deletion; wrong password, no
  deletion; and once it has happened the token in the iPad's hand is dead
  rather than pointing at a row that is gone.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
const uniqueEmail = (p = 'del') => `${p}-${Date.now()}-${Math.random().toString(16).slice(2)}@hybrid.test`

let keeperId: string

beforeAll(async () => {
  /* An administrator that outlives every test here, so the last-admin guard is
     never what makes one of these pass. */
  const keeper = await createUser({ email: uniqueEmail('keeper'), password: PASSWORD, name: 'Keeper', role: 'admin' })
  keeperId = keeper.id
})

afterAll(async () => { await deleteUser(keeperId).catch(() => {}) })

async function anOwner() {
  const user = await createUser({ email: uniqueEmail(), password: PASSWORD, name: 'Owner', role: 'owner' })
  const { token } = await createSession(user.id, 'vitest')
  return { id: user.id, token }
}

describe('deleting your own account', () => {
  it('refuses an anonymous caller', async () => {
    const res = await request(app).delete('/api/auth/me').send({ password: PASSWORD })
    expect(res.status).toBe(401)
  })

  it('refuses without the current password', async () => {
    const owner = await anOwner()
    const res = await request(app).delete('/api/auth/me')
      .set({ Authorization: `Bearer ${owner.token}` })
      .send({ password: 'not-the-password' })

    expect(res.status).toBe(401)
    /* The point of the assertion: a wrong password must leave the row alone. */
    expect(await findById(owner.id)).toBeTruthy()
    await deleteUser(owner.id).catch(() => {})
  })

  it('requires a password at all', async () => {
    const owner = await anOwner()
    const res = await request(app).delete('/api/auth/me')
      .set({ Authorization: `Bearer ${owner.token}` })
      .send({})

    expect(res.status).toBe(400)
    expect(await findById(owner.id)).toBeTruthy()
    await deleteUser(owner.id).catch(() => {})
  })

  it('deletes the account and kills the session that asked', async () => {
    const owner = await anOwner()
    const auth = { Authorization: `Bearer ${owner.token}` }

    /* The session works before. */
    expect((await request(app).get('/api/auth/me').set(auth)).status).toBe(200)

    const res = await request(app).delete('/api/auth/me').set(auth).send({ password: PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body.deleted).toBe(true)

    expect(await findById(owner.id)).toBeFalsy()
    /* And the iPad still holding that token is signed out, not holding a token
       for a row that no longer exists. */
    expect((await request(app).get('/api/auth/me').set(auth)).status).toBe(401)
  })
})
