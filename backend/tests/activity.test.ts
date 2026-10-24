import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  ACTIVITY — who changed what, and why.

  The owner's rule: adding needs no reason; changing or removing does, and
  every admin sees it. These check the server enforces that on its own (a
  screen that forgets to ask cannot skip it), that the history records the
  before and after, and that product availability travels to the showroom.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let adminToken = ''
let ownerToken = ''
const userIds: string[] = []
const tileIds: string[] = []
const designIds: string[] = []
let collectionId = ''

const bare = () => ({ Authorization: `Bearer ${adminToken}` })
const why = (reason: string) => ({ ...bare(), 'X-Change-Reason': encodeURIComponent(reason) })

async function history(query = '') {
  const res = await request(app).get(`/api/admin/activity${query}`).set(bare())
  return res.body.entries as {
    action: string; entityType: string; entityId: string; entityName: string
    reason: string; actorName: string; changes: Record<string, [unknown, unknown]>
  }[]
}

async function newTile(code: string) {
  const res = await request(app).post('/api/admin/products').set(bare()).send({
    name: `Activity ${code}`, code, collectionId, type: 'Tile', finish: 'Matt', colour: 'White',
    size: '600x600', thickness: '9mm', price: 1200, priceUnit: 'sqft', status: 'published',
  })
  tileIds.push(res.body.id)
  return res
}

beforeAll(async () => {
  for (const role of ['admin', 'owner'] as const) {
    const user = await createUser({
      email: `activity-${role}-${Date.now()}@hybrid.test`, password: PASSWORD, name: `Activity ${role}`, role,
    })
    userIds.push(user.id)
    const { token } = await createSession(user.id, 'vitest')
    if (role === 'admin') adminToken = token
    else ownerToken = token
  }
  collectionId = (await request(app).get('/api/catalogue').set(bare())).body.collections[0].id
})

afterAll(async () => {
  for (const id of designIds) await request(app).delete(`/api/designs/${id}`).set(why('test cleanup')).catch(() => {})
  for (const id of tileIds) await request(app).delete(`/api/admin/products/${id}`).set(why('test cleanup')).catch(() => {})
  for (const id of userIds) await deleteUser(id).catch(() => {})
})

describe('adding needs no reason, changing does', () => {
  it('records a new tile with who added it', async () => {
    const made = await newTile(`AC-${Date.now().toString(36).slice(-5)}`)
    expect(made.status).toBe(201)
    const [entry] = await history(`?type=tile&q=${encodeURIComponent(made.body.name)}`)
    expect(entry).toMatchObject({ action: 'created', entityType: 'tile', entityId: made.body.id, reason: '' })
    expect(entry!.actorName).toMatch(/Activity admin/)
  })

  it('refuses an edit without a reason, and records the before and after with one', async () => {
    const made = await newTile(`AE-${Date.now().toString(36).slice(-5)}`)

    const silent = await request(app).patch(`/api/admin/products/${made.body.id}`).set(bare()).send({ price: 1350 })
    expect(silent.status).toBe(400)
    expect(silent.body.error).toMatch(/say why you are editing this tile/i)

    /* Any language survives the header. */
    const reason = 'New price list from the factory — ₹1350 from October'
    const res = await request(app).patch(`/api/admin/products/${made.body.id}`).set(why(reason))
      .send({ price: 1350, availability: 'low-stock', availabilityNote: 'only 40 boxes' })
    expect(res.status).toBe(200)

    const [entry] = await history(`?type=tile&action=edited&q=${encodeURIComponent(made.body.name)}`)
    expect(entry).toMatchObject({ action: 'edited', reason })
    expect(entry!.changes.price).toEqual([1200, 1350])
    expect(entry!.changes.availability).toEqual(['', 'low-stock'])
    /* Fields that did not change are not listed. */
    expect(entry!.changes).not.toHaveProperty('name')
  })

  it('refuses hiding and deleting without a reason', async () => {
    const made = await newTile(`AD-${Date.now().toString(36).slice(-5)}`)
    expect((await request(app).post(`/api/admin/products/${made.body.id}/unpublish`).set(bare())).status).toBe(400)
    expect((await request(app).post(`/api/admin/products/${made.body.id}/unpublish`).set(why('Discontinued by the factory'))).status).toBe(200)

    expect((await request(app).delete(`/api/admin/products/${made.body.id}`).set(bare())).status).toBe(400)
    expect((await request(app).delete(`/api/admin/products/${made.body.id}`).set(why('Entered twice by mistake'))).status).toBe(200)

    const entries = await history(`?type=tile&q=${encodeURIComponent(made.body.name)}`)
    expect(entries.map((e) => e.action)).toEqual(['deleted', 'hidden', 'created'])
    expect(entries[0]!.reason).toBe('Entered twice by mistake')
  })

  it('treats a photo put into an empty slot as adding, and taking it out as removing', async () => {
    const made = await newTile(`AP-${Date.now().toString(36).slice(-5)}`)
    const jpeg = await sharp({ create: { width: 900, height: 900, channels: 3, background: '#ccbbaa' } }).jpeg().toBuffer()
    const up = await request(app).post('/api/assets/product').set(bare()).attach('file', jpeg, { filename: 'face.jpg' })

    expect((await request(app).put(`/api/assets/attach/products/${made.body.id}/image`).set(bare())
      .send({ storageKey: up.body.storageKey })).status).toBe(200)
    const removeSilently = await request(app).put(`/api/assets/attach/products/${made.body.id}/image`).set(bare())
      .send({ storageKey: null })
    expect(removeSilently.status).toBe(400)
    expect((await request(app).put(`/api/assets/attach/products/${made.body.id}/image`).set(why('Wrong photo'))
      .send({ storageKey: null })).status).toBe(200)

    const actions = (await history(`?type=tile&q=${encodeURIComponent(made.body.name)}`)).map((e) => e.action)
    expect(actions.slice(0, 2)).toEqual(['photo-removed', 'photo-added'])
    await request(app).delete(`/api/assets/${up.body.id}`).set(why('test cleanup'))
  })
})

describe('availability', () => {
  it('reaches the Product Portfolio, and refuses a value it does not know', async () => {
    const made = await newTile(`AV-${Date.now().toString(36).slice(-5)}`)
    await request(app).patch(`/api/admin/products/${made.body.id}`).set(why('Stock check'))
      .send({ availability: 'out-of-stock', availabilityNote: 'next batch 10 Oct' })
    const tile = (await request(app).get('/api/catalogue').set(bare())).body.products.find((p: { id: string }) => p.id === made.body.id)
    expect(tile).toMatchObject({ availability: 'out-of-stock', availabilityNote: 'next batch 10 Oct' })

    const bad = await request(app).patch(`/api/admin/products/${made.body.id}`).set(why('Stock check'))
      .send({ availability: 'maybe' })
    expect(bad.status).toBe(400)
  })
})

describe('moodboards', () => {
  it('records who made, changed and deleted one — the last two with a reason', async () => {
    const products = (await request(app).get('/api/catalogue').set(bare())).body.products.slice(0, 2)
    const items = (ids: string[]) => ids.map((productId, i) => ({ id: `i${i}`, kind: 'material', productId, x: 0, y: 0, w: 10, h: 10, rot: 0, z: i }))
    const made = await request(app).post('/api/designs').set(bare())
      .send({ kind: 'moodboard', name: 'Activity board', items: items([products[0].id]) })
    expect(made.status).toBe(201)
    designIds.push(made.body.id)

    const edit = { kind: 'moodboard', name: 'Activity board', items: items([products[0].id, products[1].id]) }
    expect((await request(app).put(`/api/designs/${made.body.id}`).set(bare()).send(edit)).status).toBe(400)
    expect((await request(app).put(`/api/designs/${made.body.id}`).set(why('Added the matching wall tile')).send(edit)).status).toBe(200)
    /* Saving it again exactly as it is changes nothing: no reason, no line. */
    expect((await request(app).put(`/api/designs/${made.body.id}`).set(bare()).send(edit)).status).toBe(200)
    expect((await request(app).delete(`/api/designs/${made.body.id}`).set(bare())).status).toBe(400)
    expect((await request(app).delete(`/api/designs/${made.body.id}`).set(why('Replaced by the spring board'))).status).toBe(200)

    const entries = await history(`?type=moodboard&q=Activity%20board`)
    expect(entries.map((e) => e.action)).toEqual(['deleted', 'edited', 'created'])
    expect(entries[1]!.changes.tiles![1]).toContain(products[1].name)
  })
})

describe('the history itself', () => {
  it('is for admins only, and lists who has acted, for the filter', async () => {
    expect((await request(app).get('/api/admin/activity').set({ Authorization: `Bearer ${ownerToken}` })).status).toBe(403)
    const res = await request(app).get('/api/admin/activity').set(bare())
    expect(res.body.actors.some((a: { name: string }) => /Activity admin/.test(a.name))).toBe(true)
  })

  it('filters in plain words: added, changed, removed', async () => {
    const removed = await history('?group=removed&limit=200')
    expect(removed.length).toBeGreaterThan(0)
    expect(removed.every((e) => ['deleted', 'declined'].includes(e.action) || e.action.endsWith('-removed'))).toBe(true)
    const added = await history('?group=added&limit=200')
    expect(added.some((e) => e.action === 'created')).toBe(true)
    expect(added.some((e) => e.action === 'deleted')).toBe(false)
  })
})
