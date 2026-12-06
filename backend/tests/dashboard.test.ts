import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  THE DASHBOARD'S NUMBERS are for admins. The same counts are served publicly
  to the separate usage dashboard, but the one inside the app is not shown to —
  and must not answer — a Sales person or someone signed out.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
const tokens: Record<string, string> = {}
const userIds: string[] = []

beforeAll(async () => {
  for (const role of ['admin', 'owner'] as const) {
    const user = await createUser({ email: `dash-${role}-${Date.now()}@tiletheory.test`, password: PASSWORD, name: role, role })
    userIds.push(user.id)
    tokens[role] = (await createSession(user.id, 'vitest')).token
  }
})

afterAll(async () => {
  for (const id of userIds) await deleteUser(id).catch(() => {})
})

describe('GET /api/admin/generations', () => {
  it('gives an admin the counts', async () => {
    const res = await request(app).get('/api/admin/generations').set('Authorization', `Bearer ${tokens.admin}`)
    expect(res.status).toBe(200)
    for (const k of ['total', 'today', 'thisWeek', 'thisMonth', 'thisYear']) expect(typeof res.body[k]).toBe('number')
    expect(res.body.daily).toHaveLength(30)
    expect(res.body.monthly).toHaveLength(12)
  })
  it('refuses a Sales person', async () => {
    const res = await request(app).get('/api/admin/generations').set('Authorization', `Bearer ${tokens.owner}`)
    expect(res.status).toBe(403)
  })
  it('refuses someone who is not signed in', async () => {
    const res = await request(app).get('/api/admin/generations')
    expect(res.status).toBe(401)
  })
})
