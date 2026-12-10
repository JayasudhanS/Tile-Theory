import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  A NEW COLLECTION, MADE FROM THE TILE FORM.

  The admin names a collection while adding a tile; the collection is created,
  the tile is saved into it, and both appear in the catalogue the showroom
  reads — so the tile shows in TT Collections under its new collection.
*/

let token = ''
let userId = ''
let collectionId = ''
let productId = ''
const asAdmin = () => ({ Authorization: `Bearer ${token}`, 'X-Change-Reason': 'test change' })

beforeAll(async () => {
  const user = await createUser({ email: `collection-flow-${Date.now()}@tiletheory.test`, password: 'a-perfectly-reasonable-passphrase', name: 'Admin', role: 'admin' })
  userId = user.id
  token = (await createSession(user.id, 'vitest')).token
})

afterAll(async () => {
  if (productId) await request(app).delete(`/api/admin/products/${productId}`).set(asAdmin()).catch(() => {})
  if (collectionId) await request(app).delete(`/api/admin/collections/${collectionId}`).set(asAdmin()).catch(() => {})
  await deleteUser(userId).catch(() => {})
})

describe('adding a tile to a brand-new collection', () => {
  it('creates the collection, saves the tile in it, and shows both in the catalogue', async () => {
    const col = await request(app).post('/api/admin/collections').set(asAdmin()).send({ name: `Flow test ${Date.now()}` })
    expect(col.status).toBe(201)
    collectionId = col.body.id

    const tile = await request(app).post('/api/admin/products').set(asAdmin()).send({
      name: 'Flow test tile', code: `FLOW-${Date.now()}`, collectionId,
      type: 'Porcelain', finish: 'Matt', colour: 'Grey', size: '600x600', thickness: '8mm', status: 'published',
    })
    expect(tile.status).toBe(201)
    productId = tile.body.id

    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    expect(cat.status).toBe(200)
    expect(cat.body.collections.map((c: { id: string }) => c.id)).toContain(collectionId)
    const saved = cat.body.products.find((p: { id: string }) => p.id === productId)
    expect(saved?.collectionId).toBe(collectionId)
  })

  it('refuses a tile with no collection, with a message', async () => {
    const res = await request(app).post('/api/admin/products').set(asAdmin()).send({
      name: 'No collection', code: `NOCOL-${Date.now()}`, collectionId: '',
      type: 'Porcelain', finish: 'Matt', colour: 'Grey', size: '600x600', thickness: '8mm',
    })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  })
})
