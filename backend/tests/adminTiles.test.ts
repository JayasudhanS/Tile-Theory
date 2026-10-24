import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  The Tiles screen's round trip: add a tile with everything filled in, change
  any of it later — name, collection, category, price — hide it, delete it.

  Price is the new part. The admin could never set one: the product schema did
  not accept it, so a zod object silently stripped it and the save "worked"
  while nothing changed.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let token: string
let userId: string
let collectionA: string
const made: { products: string[]; collections: string[] } = { products: [], collections: [] }

const asAdmin = () => ({ Authorization: `Bearer ${token}`, 'X-Change-Reason': 'test change' })
const code = () => `TT-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1000)}`

const tile = (overrides: Record<string, unknown> = {}) => ({
  name: 'Salina White',
  code: code(),
  collectionId: collectionA,
  type: 'Tile',
  finish: 'matt',
  colour: 'White',
  size: '600 X 1200',
  thickness: '9MM',
  description: 'A calm white.',
  ...overrides,
})

beforeAll(async () => {
  const user = await createUser({
    email: `tiles-${Date.now()}@hybrid.test`, password: PASSWORD, name: 'Tiles', role: 'admin',
  })
  userId = user.id
  token = (await createSession(user.id, 'vitest')).token
  const cat = await request(app).get('/api/catalogue').set(asAdmin())
  collectionA = cat.body.collections[0].id
})

afterAll(async () => {
  for (const id of made.products) {
    await request(app).delete(`/api/admin/products/${id}`).set(asAdmin()).catch(() => {})
  }
  for (const id of made.collections) {
    await request(app).delete(`/api/admin/collections/${id}`).set(asAdmin()).catch(() => {})
  }
  await deleteUser(userId).catch(() => {})
})

describe('tiles — add, edit, hide, delete', () => {
  it('adds a visible tile with a price, normalising the category values', async () => {
    const res = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ status: 'published', price: 85, priceUnit: 'sqft' }))
    expect(res.status).toBe(201)
    made.products.push(res.body.id)

    expect(res.body.status).toBe('published')
    expect(res.body.price).toBe(85)
    expect(res.body.priceUnit).toBe('sqft')
    expect(res.body.finish).toBe('Matt')
    expect(res.body.size).toBe('600x1200')

    /* Visible to the showroom straight away. */
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    expect(cat.body.products.some((p: { id: string }) => p.id === res.body.id)).toBe(true)
  })

  it('changes name, collection and category, keeping a price it was not told about', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ price: 120, priceUnit: 'panel' }))
    made.products.push(created.body.id)

    const coll = await request(app).post('/api/admin/collections').set(asAdmin()).send({ name: 'Test Stone' })
    expect(coll.status).toBe(201)
    made.collections.push(coll.body.id)

    const res = await request(app).patch(`/api/admin/products/${created.body.id}`).set(asAdmin())
      .send({ name: 'Salina Ivory', collectionId: coll.body.id, finish: 'Glossy' })
    expect(res.status).toBe(200)
    expect(res.body.name).toBe('Salina Ivory')
    expect(res.body.collectionId).toBe(coll.body.id)
    expect(res.body.finish).toBe('Glossy')
    expect(res.body.price).toBe(120)
    expect(res.body.priceUnit).toBe('panel')
  })

  it('clears a price to "on request" and refuses a fractional one', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ price: 99 }))
    made.products.push(created.body.id)

    const cleared = await request(app).patch(`/api/admin/products/${created.body.id}`).set(asAdmin())
      .send({ price: null })
    expect(cleared.status).toBe(200)
    expect(cleared.body.price).toBeNull()

    const bad = await request(app).patch(`/api/admin/products/${created.body.id}`).set(asAdmin())
      .send({ price: 12.5 })
    expect(bad.status).toBe(400)
  })

  it('hides a tile from the showroom by saving it as a draft', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ status: 'published' }))
    made.products.push(created.body.id)

    const res = await request(app).patch(`/api/admin/products/${created.body.id}`).set(asAdmin())
      .send({ status: 'draft' })
    expect(res.body.status).toBe('draft')

    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    expect(cat.body.products.some((p: { id: string }) => p.id === created.body.id)).toBe(false)
  })

  it('carries brand, category and the endless/random tag', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ brand: 'Varmora Grande', category: 'floor & wall', pattern: 'endless', status: 'published' }))
    expect(created.status).toBe(201)
    made.products.push(created.body.id)
    expect(created.body.brand).toBe('Varmora Grande')
    /* Classified the way every other facet is, so "floor & wall" typed twice
       cannot become two categories in the portfolio's filter. */
    expect(created.body.category).toBe('Floor & wall')
    expect(created.body.pattern).toBe('endless')

    /* A tile nobody has classified says so, rather than claiming a default. */
    const plain = await request(app).post('/api/admin/products').set(asAdmin()).send(tile())
    made.products.push(plain.body.id)
    expect(plain.body.brand).toBe('Varmora')
    expect(plain.body.category).toBe('')
    expect(plain.body.pattern).toBe('')

    /* And an edit that does not mention them leaves them where they were. */
    const renamed = await request(app).patch(`/api/admin/products/${created.body.id}`).set(asAdmin())
      .send({ name: 'Salina Grande' })
    expect(renamed.body.brand).toBe('Varmora Grande')
    expect(renamed.body.category).toBe('Floor & wall')
    expect(renamed.body.pattern).toBe('endless')

    /* Only the two tags mean anything downstream. */
    const bad = await request(app).patch(`/api/admin/products/${created.body.id}`).set(asAdmin())
      .send({ pattern: 'stripey' })
    expect(bad.status).toBe(400)

    /* The showroom sees all three. */
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const live = cat.body.products.find((p: { id: string }) => p.id === created.body.id)
    expect(live).toMatchObject({ brand: 'Varmora Grande', category: 'Floor & wall', pattern: 'endless' })

    /* And the admin's own suggestions offer what is already in use. */
    const facets = await request(app).get('/api/admin/facets').set(asAdmin())
    expect(facets.body.brand).toContain('Varmora Grande')
    expect(facets.body.category).toContain('Floor & wall')
  })

  it('lists every format the tile is made in, its own always among them', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ size: '600 X 1200', sizes: ['800 x 800', '600x1200'], status: 'published' }))
    made.products.push(created.body.id)

    /* Written three ways, stored one way, and no duplicate of the tile's own. */
    expect(created.body.sizes).toEqual(['600x1200', '800x800'])

    /* A tile told nothing about its formats still answers truthfully. */
    const plain = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ size: '900x900' }))
    made.products.push(plain.body.id)
    expect(plain.body.sizes).toEqual(['900x900'])

    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const live = cat.body.products.find((p: { id: string }) => p.id === created.body.id)
    expect(live.sizes).toEqual(['600x1200', '800x800'])
  })

  it('keeps a tile’s other photographs in order, and drops them with the tile', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ status: 'published' }))
    made.products.push(created.body.id)
    const id = created.body.id

    const keys = ['product/2026-09/aaa', 'product/2026-09/bbb', 'product/2026-09/ccc']
    for (const storageKey of keys) {
      const res = await request(app).post(`/api/admin/products/${id}/images`).set(asAdmin())
        .send({ storageKey })
      expect(res.status).toBe(201)
    }

    const listed = await request(app).get(`/api/admin/products/${id}/images`).set(asAdmin())
    expect(listed.body.map((r: { storageKey: string }) => r.storageKey)).toEqual(keys)

    /* The order is the point: the portfolio stacks them to show the repeat. */
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const live = cat.body.products.find((p: { id: string }) => p.id === id)
    expect(live.images).toEqual(keys)

    /* Removing the middle one leaves the rest in order. */
    const middle = listed.body[1]
    expect((await request(app).delete(`/api/admin/products/${id}/images/${middle.id}`).set(asAdmin())).status).toBe(200)
    const after = await request(app).get(`/api/admin/products/${id}/images`).set(asAdmin())
    expect(after.body.map((r: { storageKey: string }) => r.storageKey)).toEqual([keys[0], keys[2]])

    /* And they belong to the tile — deleting it takes them, rather than
       leaving rows pointing at a product that no longer exists. */
    expect((await request(app).delete(`/api/admin/products/${id}`).set(asAdmin())).status).toBe(200)
    const orphans = await request(app).get(`/api/admin/products/${id}/images`).set(asAdmin())
    expect(orphans.body).toEqual([])
  })

  it('will not delete an uploaded photograph a tile is still showing', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin()).send(tile())
    made.products.push(created.body.id)

    const png = await sharp({
      create: { width: 900, height: 900, channels: 3, background: { r: 210, g: 200, b: 180 } },
    }).png().toBuffer()
    const up = await request(app).post('/api/assets/product').set(asAdmin())
      .attach('file', png, { filename: 'extra.png' })
    expect(up.status).toBe(201)

    await request(app).post(`/api/admin/products/${created.body.id}/images`).set(asAdmin())
      .send({ storageKey: up.body.storageKey })

    const blocked = await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())
    expect(blocked.status).toBe(409)

    /* Detached from the tile, the same asset deletes cleanly. */
    const listed = await request(app).get(`/api/admin/products/${created.body.id}/images`).set(asAdmin())
    await request(app).delete(`/api/admin/products/${created.body.id}/images/${listed.body[0].id}`).set(asAdmin())
    expect((await request(app).delete(`/api/assets/${up.body.id}`).set(asAdmin())).status).toBe(200)
  })

  it('refuses a code another tile already uses', async () => {
    const first = await request(app).post('/api/admin/products').set(asAdmin()).send(tile())
    made.products.push(first.body.id)
    const clash = await request(app).post('/api/admin/products').set(asAdmin())
      .send(tile({ code: first.body.code }))
    expect(clash.status).toBe(409)
    expect(clash.body.error).toMatch(/already in use/)
  })

  it('reports nothing using a fresh tile, then deletes it', async () => {
    const created = await request(app).post('/api/admin/products').set(asAdmin()).send(tile())
    const refs = await request(app).get(`/api/admin/products/${created.body.id}/references`).set(asAdmin())
    expect(refs.body.total).toBe(0)
    expect((await request(app).delete(`/api/admin/products/${created.body.id}`).set(asAdmin())).status).toBe(200)
  })
})
