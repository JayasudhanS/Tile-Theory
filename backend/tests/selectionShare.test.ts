import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'
import { ratePerSqft, selectionOf } from '../src/share/selection.js'
import { buildPrompt } from '../src/ai/mockups.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  THE NOVEMBER 2026 CHANGES, as the owner asked for them:

    · tiles ticked in the Product Portfolio are shared on their own, as
      "details" or as an "estimate" (amount per square foot) — by code, never
      by name — and the PDF follows the choice;
    · every shared document carries the salesperson's name and phone number;
    · a moodboard saved without a name is called by its number, TT-MB-001;
    · a tile's photograph is ONE tile unless the admin says it shows tiles laid.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let adminToken = ''
let salesToken = ''
const userIds: string[] = []
const designIds: string[] = []
const asAdmin = () => ({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test change' })
const asSales = () => ({ Authorization: `Bearer ${salesToken}`, 'X-Change-Reason': 'test change' })
let tiles: { id: string; code: string; name: string; size: string }[] = []
const original: Record<string, { price: number | null; priceUnit: string }> = {}

const pdfOf = (id: string) => request(app).get(`/s/${id}/pdf`).buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = []
  res.on('data', (c: Buffer) => chunks.push(c))
  res.on('end', () => cb(null, Buffer.concat(chunks)))
})

beforeAll(async () => {
  for (const role of ['admin', 'owner'] as const) {
    const user = await createUser({
      email: `selection-${role}-${Date.now()}@tiletheory.test`, password: PASSWORD,
      name: role === 'owner' ? 'Priya Sales' : 'Admin Person', role,
    })
    userIds.push(user.id)
    const { token } = await createSession(user.id, 'vitest')
    if (role === 'admin') adminToken = token
    else salesToken = token
  }
  const cat = await request(app).get('/api/catalogue').set(asAdmin())
  tiles = cat.body.products.slice(0, 3)
  for (const t of cat.body.products.slice(0, 3)) original[t.id] = { price: t.price ?? null, priceUnit: t.priceUnit ?? 'panel' }
  /* One priced per sq ft, one per sq m, one left "on request". */
  await request(app).patch(`/api/admin/products/${tiles[0]!.id}`).set(asAdmin()).send({ price: 120, priceUnit: 'sqft' })
  await request(app).patch(`/api/admin/products/${tiles[1]!.id}`).set(asAdmin()).send({ price: 1076, priceUnit: 'sqm' })
  await request(app).patch(`/api/admin/products/${tiles[2]!.id}`).set(asAdmin()).send({ price: null })
})

afterAll(async () => {
  for (const t of tiles) await request(app).patch(`/api/admin/products/${t.id}`).set(asAdmin()).send(original[t.id]!).catch(() => {})
  for (const id of designIds) await request(app).delete(`/api/designs/${id}`).set(asAdmin()).catch(() => {})
  for (const id of userIds) await deleteUser(id).catch(() => {})
})

describe('rates, brought to one unit', () => {
  const tile = (over: Partial<ApiProduct>) => ({ size: '600x600', priceUnit: 'panel', ...over }) as ApiProduct
  it('reads per sq ft, per sq m and per piece as rupees per square foot', () => {
    expect(ratePerSqft(tile({ price: 120, priceUnit: 'sqft' }))).toBe(120)
    expect(ratePerSqft(tile({ price: 1076.39, priceUnit: 'sqm' }))).toBeCloseTo(100, 1)
    /* A 600 × 600 mm piece covers 3.875 sq ft. */
    expect(ratePerSqft(tile({ price: 387.5, priceUnit: 'panel' }))).toBeCloseTo(100, 0)
    expect(ratePerSqft(tile({ price: null }))).toBeNull()
  })
  it('uses a rate the salesperson typed in place of the catalogue price, for that share only', () => {
    const t = tiles[0]!
    const sel = selectionOf({ format: 'estimate', sections: [{ kind: 'product', productId: t.id, areaSqft: 100, ratePerSqft: 77.5 }] })!
    expect(sel.rows[0]!.custom).toBe(true)
    expect(sel.rows[0]!.rate).toBe(77.5)
    expect(sel.rows[0]!.amount).toBe(7750)
    expect(sel.total).toBe(7750)
    const plain = selectionOf({ format: 'estimate', sections: [{ kind: 'product', productId: t.id, areaSqft: 100 }] })!
    expect(plain.rows[0]!.custom).toBe(false)
    expect(plain.rows[0]!.rate).toBe(120)
  })
  it('is only a selection when the share says which document it is', () => {
    expect(selectionOf({ sections: [{ kind: 'product', productId: 'x' }] })).toBeNull()
  })
})

describe('your own phone number', () => {
  it('is yours to set, checked, and comes back with who you are', async () => {
    expect((await request(app).patch('/api/auth/me').set(asSales()).send({ phone: 'call me maybe' })).status).toBe(400)
    const set = await request(app).patch('/api/auth/me').set(asSales()).send({ phone: '+91 98765 43210' })
    expect(set.status).toBe(200)
    expect(set.body.user).toMatchObject({ name: 'Priya Sales', phone: '+91 98765 43210' })
    expect((await request(app).get('/api/auth/me').set(asSales())).body.user.phone).toBe('+91 98765 43210')
  })
  it('can be set for someone by an admin', async () => {
    const res = await request(app).patch(`/api/auth/users/${userIds[1]}`).set(asAdmin()).send({ phone: '+91 98765 43210' })
    expect(res.status).toBe(200)
    const listed = (await request(app).get('/api/auth/users').set(asAdmin())).body.find((u: { id: string }) => u.id === userIds[1])
    expect(listed.phone).toBe('+91 98765 43210')
  })
})

describe('sharing the tiles ticked in the Product Portfolio', () => {
  it('as product details: codes, specifications and rates — never names — signed by the salesperson', async () => {
    const share = await request(app).post('/api/share').set(asSales()).send({
      title: '3 tiles selected for you', format: 'details', clientName: 'Meera',
      sections: tiles.map((t) => ({ kind: 'product', productId: t.id })),
    })
    expect(share.status).toBe(200)
    const page = await request(app).get(`/s/${share.body.id}`)
    expect(page.status).toBe(200)
    expect(page.text).toContain('Product details')
    for (const t of tiles) {
      expect(page.text).toContain(t.code)
      /* A name that is not also the code must not reach the customer. */
      if (!t.code.includes(t.name) && !t.name.includes(t.code)) expect(page.text).not.toContain(`>${t.name}<`)
    }
    expect(page.text).toContain('Rs. 120 / sq ft')
    expect(page.text).toContain('Price on request')
    expect(page.text).toContain('Priya Sales')
    expect(page.text).toContain('+91 98765 43210')
    expect(page.text).not.toContain('Estimate')

    const pdf = await pdfOf(share.body.id)
    expect(pdf.status).toBe(200)
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('as an estimate: rate per sq ft × area for each tile, and a total of what can be worked out', async () => {
    const share = await request(app).post('/api/share').set(asSales()).send({
      title: 'Estimate for 3 tiles', format: 'estimate',
      sections: [
        { kind: 'product', productId: tiles[0]!.id, areaSqft: 100 },   // 120 × 100 = 12,000
        { kind: 'product', productId: tiles[1]!.id, areaSqft: 50 },    // ≈ 99.96 × 50 = 4,998
        { kind: 'product', productId: tiles[2]!.id, areaSqft: 80 },    // on request: no amount
      ],
    })
    expect(share.status).toBe(200)
    const page = await request(app).get(`/s/${share.body.id}`)
    expect(page.text).toContain('Estimate')
    expect(page.text).toContain('Rs. 12,000')
    expect(page.text).toContain('Rs. 4,998')
    expect(page.text).toContain('On request')
    /* 12,000 + 4,998, and it says the total is partial. */
    expect(page.text).toContain('Rs. 16,998')
    expect(page.text).toContain('Total of the amounts shown')
    expect(page.text).toContain('230 sq ft')

    const pdf = await pdfOf(share.body.id)
    expect(pdf.status).toBe(200)
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')

    /* The two documents are different documents. */
    const details = await request(app).post('/api/share').set(asSales()).send({
      title: 'Same tiles', format: 'details', sections: tiles.map((t) => ({ kind: 'product', productId: t.id })),
    })
    const other = await pdfOf(details.body.id)
    expect((other.body as Buffer).length).not.toBe((pdf.body as Buffer).length)
  })

  it('holds tiles only, and refuses a negative area', async () => {
    const mixed = await request(app).post('/api/share').set(asSales()).send({
      format: 'details', sections: [{ kind: 'product', productId: tiles[0]!.id }, { kind: 'design', design: { kind: 'moodboard', name: 'B', items: [] } }],
    })
    expect(mixed.status).toBe(400)
    const bad = await request(app).post('/api/share').set(asSales()).send({
      format: 'estimate', sections: [{ kind: 'product', productId: tiles[0]!.id, areaSqft: -5 }],
    })
    expect(bad.status).toBe(400)
  })

  it('an ordinary share still carries the salesperson, and keeps its own layout', async () => {
    const share = await request(app).post('/api/share').set(asSales()).send({
      title: 'One tile', sections: [{ kind: 'product', productId: tiles[0]!.id }],
    })
    const page = await request(app).get(`/s/${share.body.id}`)
    expect(page.text).toContain('Priya Sales')
    expect(page.text).not.toContain('Product details')
    expect((await pdfOf(share.body.id)).status).toBe(200)
  })
})

describe('moodboard numbers', () => {
  it('names a moodboard saved without a name TT-MB-00N, and keeps a name that was given', async () => {
    const items = [{ id: 'i0', kind: 'material', productId: tiles[0]!.id, x: 0, y: 0, w: 10, h: 10, rot: 0, z: 0 }]
    const unnamed = await request(app).post('/api/designs').set(asAdmin()).send({ kind: 'moodboard', name: '', items })
    expect(unnamed.status).toBe(201)
    designIds.push(unnamed.body.id)
    expect(unnamed.body.number).toBeGreaterThan(0)
    expect(unnamed.body.name).toBe(`TT-MB-${String(unnamed.body.number).padStart(3, '0')}`)

    const named = await request(app).post('/api/designs').set(asAdmin()).send({ kind: 'moodboard', name: 'Warm lobby', items })
    designIds.push(named.body.id)
    expect(named.body.name).toBe('Warm lobby')
    expect(named.body.number).toBe(unnamed.body.number + 1)

    /* Saving it again with the name cleared does not blank it. */
    const again = await request(app).put(`/api/designs/${named.body.id}`).set(asAdmin()).send({ kind: 'moodboard', name: '', items })
    expect(again.body.name).toBe('Warm lobby')
  })
})

describe('what a tile photograph shows', () => {
  it('is one tile unless an admin says it shows tiles laid', async () => {
    const before = (await request(app).get('/api/catalogue').set(asAdmin())).body.products.find((p: { id: string }) => p.id === tiles[0]!.id)
    const set = await request(app).patch(`/api/admin/products/${tiles[0]!.id}`).set(asAdmin()).send({ faceShows: 'laid' })
    expect(set.status).toBe(200)
    expect(set.body.faceShows).toBe('laid')
    expect((await request(app).patch(`/api/admin/products/${tiles[0]!.id}`).set(asAdmin()).send({ faceShows: 'tiled' })).status).toBe(400)
    await request(app).patch(`/api/admin/products/${tiles[0]!.id}`).set(asAdmin()).send({ faceShows: before.faceShows ?? 'single' })
  })

  it('tells the model a printed pattern is one tile, not a tile per shape', () => {
    const p = {
      id: 'dia', name: 'Sand Diagonal', code: 'TC-002', collectionId: 'c', brand: '', category: '', pattern: '',
      type: 'Ceramic', finish: 'Matt', colour: 'Beige', size: '305x305', thickness: '', description: '',
      sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '', faceShows: 'single',
    } as ApiProduct
    const prompt = buildPrompt({
      description: 'a 10 x 10 ft room', hasRoom: false, stage: true,
      placed: [{ surface: 'Floor', product: p }], motifTiles: { dia: { nx: 3, ny: 3 } },
    })
    expect(prompt).toContain('ITS FACE IS PRINTED WITH A PATTERN')
    expect(prompt).toContain('exactly 3 × 3 shapes')
    expect(prompt).toContain('Never draw one printed shape as a whole tile')
    expect(prompt).not.toContain('ALREADY LAID')
  })
})
