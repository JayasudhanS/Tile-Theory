import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  TTMockup — a mockup is a picture, a name, a category and a description.

  These cover what the admin's "+" does end to end: create the mockup from its
  words, upload the picture and attach it, edit it, and delete it along with
  its picture. Plus the slot rule that stops a 360° panorama being shown flat
  as a mockup, or a flat picture being wrapped round the 360° viewer.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let adminToken: string
let ownerToken: string
const userIds: string[] = []
const mockupIds: string[] = []
const uploaded: string[] = []

const asAdmin = () => ({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test change' })
const asOwner = () => ({ Authorization: `Bearer ${ownerToken}` })

const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 140, g: 120, b: 100 } } }).jpeg().toBuffer()

async function upload(kind: string, file: Buffer, filename: string) {
  const res = await request(app).post(`/api/assets/${kind}`).set(asAdmin())
    .attach('file', file, { filename })
  if (res.status === 201) uploaded.push(res.body.id)
  return res
}

async function create(body: Record<string, unknown>) {
  const res = await request(app).post('/api/admin/rooms').set(asAdmin()).send(body)
  if (res.status === 201) mockupIds.push(res.body.id)
  return res
}

const attach = (id: string, slot: 'render' | 'pano', storageKey: string | null) =>
  request(app).put(`/api/assets/attach/rooms/${id}/${slot}`).set(asAdmin()).send({ storageKey })

const targetOf = async (id: string) => {
  const res = await request(app).get('/api/assets/targets').set(asAdmin())
  return res.body.rooms.find((r: { id: string }) => r.id === id)
}

beforeAll(async () => {
  for (const role of ['admin', 'owner'] as const) {
    const user = await createUser({
      email: `mockup-${role}-${Date.now()}@hybrid.test`, password: PASSWORD, name: role, role,
    })
    userIds.push(user.id)
    const { token } = await createSession(user.id, 'vitest')
    if (role === 'admin') adminToken = token
    else ownerToken = token
  }
})

afterAll(async () => {
  for (const id of mockupIds) {
    await request(app).delete(`/api/admin/rooms/${id}`).set(asAdmin()).catch(() => {})
  }
  for (const id of uploaded) {
    await request(app).delete(`/api/assets/${id}`).set(asAdmin()).catch(() => {})
  }
  for (const id of userIds) await deleteUser(id).catch(() => {})
})

describe('adding a mockup', () => {
  it('creates one from a name, a category and a description', async () => {
    const res = await create({ name: 'Marble Bath', category: 'Bathroom', description: 'A wet room in slab.' })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({
      name: 'Marble Bath', category: 'Bathroom', description: 'A wet room in slab.', renderKey: null,
    })

    /* It reaches the showroom's catalogue with its description, and nothing
       of the old surfaces. */
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const shown = cat.body.rooms.find((r: { id: string }) => r.id === res.body.id)
    expect(shown).toMatchObject({ name: 'Marble Bath', description: 'A wet room in slab.' })
    expect(shown).not.toHaveProperty('surfaces')
    expect(cat.body).not.toHaveProperty('surfaceMaterials')
  })

  it('goes to the end of the deck', async () => {
    const first = await create({ name: 'Deck A', category: 'Kitchen' })
    const second = await create({ name: 'Deck B', category: 'Kitchen' })
    expect(second.body.sortOrder).toBeGreaterThan(first.body.sortOrder)
  })

  it('files a category under the spelling that already exists', async () => {
    /* The seed has "Kitchen"; "  kitchen " is the same room to a person. */
    const res = await create({ name: 'Galley', category: '  kitchen ' })
    expect(res.body.category).toBe('Kitchen')
  })

  it('asks for a name and a category', async () => {
    const noCategory = await create({ name: 'Nameless room' })
    expect(noCategory.status).toBe(400)
    expect(noCategory.body.error).toMatch(/category/i)

    const blankName = await create({ name: '   ', category: 'Bathroom' })
    expect(blankName.status).toBe(400)
  })

  it('is admin-only', async () => {
    const res = await request(app).post('/api/admin/rooms').set(asOwner())
      .send({ name: 'Not mine', category: 'Bathroom' })
    expect(res.status).toBe(403)
  })
})

describe('the mockup picture', () => {
  it('attaches an ordinary picture — landscape or portrait', async () => {
    const m = await create({ name: 'Picture test', category: 'Bathroom' })

    const wide = await upload('room', await jpeg(2400, 1500), 'wide.jpg')
    expect(wide.status).toBe(201)
    expect(wide.body.variants).toEqual(['full', 'card', 'preview'])
    expect((await attach(m.body.id, 'render', wide.body.storageKey)).status).toBe(200)
    expect((await targetOf(m.body.id)).renderKey).toBe(wide.body.storageKey)

    /* A bathroom wall is often shot upright; that is now a mockup too. */
    const tall = await upload('room', await jpeg(1500, 2400), 'tall.jpg')
    expect(tall.status).toBe(201)
    expect((await attach(m.body.id, 'render', tall.body.storageKey)).status).toBe(200)
  })

  it('refuses a panorama as the picture — and has no 360° slot any more', async () => {
    const m = await create({ name: 'Slot test', category: 'Bathroom' })
    const pano = await upload('pano', await jpeg(4096, 2048), 'sphere.jpg')
    expect(pano.status).toBe(201)

    const wrongAsPicture = await attach(m.body.id, 'render', pano.body.storageKey)
    expect(wrongAsPicture.status).toBe(400)
    expect(wrongAsPicture.body.error).toMatch(/mockup picture/i)

    /* 360° panoramas are no longer uploaded in the admin dashboard. */
    expect((await attach(m.body.id, 'pano', pano.body.storageKey)).status).toBe(404)
  })

  it('deletes the picture it replaces, so nothing is left behind in storage', async () => {
    const m = await create({ name: 'Replace test', category: 'Bathroom' })
    const first = await upload('room', await jpeg(2400, 1500), 'first.jpg')
    const second = await upload('room', await jpeg(2400, 1500), 'second.jpg')
    await attach(m.body.id, 'render', first.body.storageKey)
    expect((await attach(m.body.id, 'render', second.body.storageKey)).status).toBe(200)

    const list = await request(app).get('/api/assets?kind=room').set(asAdmin())
    const ids = list.body.map((a: { id: string }) => a.id)
    expect(ids).not.toContain(first.body.id)
    expect(ids).toContain(second.body.id)
  })

  it('will not delete a picture a mockup is still showing', async () => {
    const m = await create({ name: 'In use', category: 'Bathroom' })
    const photo = await upload('room', await jpeg(2400, 1500), 'in-use.jpg')
    await attach(m.body.id, 'render', photo.body.storageKey)
    expect((await request(app).delete(`/api/assets/${photo.body.id}`).set(asAdmin())).status).toBe(409)
  })

  it('counts pictures in coverage, apart from panoramas', async () => {
    const cov = await request(app).get('/api/assets/coverage').set(asAdmin())
    expect(cov.body.rooms.renders).toBeGreaterThanOrEqual(1)
    expect(cov.body.rooms).toHaveProperty('panoramas')
    expect(cov.body).not.toHaveProperty('surfaces')
  })

  it('no longer takes masks', async () => {
    const res = await request(app).post('/api/assets/mask').set(asAdmin())
      .attach('file', await jpeg(2400, 1500), { filename: 'floor.png' })
    expect(res.status).toBe(400)
  })
})

describe('editing and deleting', () => {
  it('changes the name, category and description', async () => {
    const m = await create({ name: 'Draft', category: 'Bedroom' })
    const res = await request(app).patch(`/api/admin/rooms/${m.body.id}`).set(asAdmin())
      .send({ name: 'Loft Bedroom', category: 'Bedroom', description: 'Under the eaves.' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ name: 'Loft Bedroom', description: 'Under the eaves.' })

    /* A partial edit leaves the rest alone. */
    const partial = await request(app).patch(`/api/admin/rooms/${m.body.id}`).set(asAdmin())
      .send({ description: 'Under the eaves, north light.' })
    expect(partial.body).toMatchObject({ name: 'Loft Bedroom', category: 'Bedroom' })
  })

  it('deletes the mockup and the picture it was holding', async () => {
    const m = await create({ name: 'Short-lived', category: 'Bathroom' })
    const photo = await upload('room', await jpeg(2400, 1500), 'gone.jpg')
    await attach(m.body.id, 'render', photo.body.storageKey)

    const res = await request(app).delete(`/api/admin/rooms/${m.body.id}`).set(asAdmin())
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ deleted: true, filesRemoved: 1 })

    const list = await request(app).get('/api/assets?kind=room').set(asAdmin())
    expect(list.body.some((a: { id: string }) => a.id === photo.body.id)).toBe(false)
    expect((await request(app).delete(`/api/admin/rooms/${m.body.id}`).set(asAdmin())).status).toBe(404)
  })
})

describe('the tiles used in a mockup', () => {
  const roomIn = async (id: string) =>
    (await request(app).get('/api/catalogue').set(asAdmin())).body.rooms.find((r: { id: string }) => r.id === id)

  it('keeps the tiles in the order the admin listed them', async () => {
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const [a, b, c] = cat.body.products.map((p: { id: string }) => p.id)

    const m = await create({ name: 'Tiled bath', category: 'Bathroom', productIds: [c, a, b] })
    expect(m.status).toBe(201)
    expect(m.body.productIds).toEqual([c, a, b])
    expect((await roomIn(m.body.id)).productIds).toEqual([c, a, b])

    /* An edit replaces the list; an edit without one leaves it alone. */
    const edited = await request(app).patch(`/api/admin/rooms/${m.body.id}`).set(asAdmin())
      .send({ productIds: [b] })
    expect(edited.body.productIds).toEqual([b])
    const wordsOnly = await request(app).patch(`/api/admin/rooms/${m.body.id}`).set(asAdmin())
      .send({ description: 'Only the words changed.' })
    expect(wordsOnly.body.productIds).toEqual([b])

    /* The admin screen gets the list with the rest of the mockup. */
    const targets = await request(app).get('/api/assets/targets').set(asAdmin())
    expect(targets.body.rooms.find((r: { id: string }) => r.id === m.body.id).productIds).toEqual([b])
  })

  it('names a tile that does not exist rather than dropping it', async () => {
    const res = await create({ name: 'Ghost tiles', category: 'Bathroom', productIds: ['p-not-a-tile'] })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/p-not-a-tile/)

    /* And no half-made mockup is left behind. */
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    expect(cat.body.rooms.some((r: { name: string }) => r.name === 'Ghost tiles')).toBe(false)
  })

  it('counts a mockup as a use of the tile, and hides a hidden tile from the showroom', async () => {
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const tile = cat.body.products[5].id
    const m = await create({ name: 'Uses a tile', category: 'Kitchen', productIds: [tile] })

    const refs = await request(app).get(`/api/admin/products/${tile}/references`).set(asAdmin())
    expect(refs.body.mockups.length).toBeGreaterThanOrEqual(1)

    await request(app).post(`/api/admin/products/${tile}/unpublish`).set(asAdmin())
    expect((await roomIn(m.body.id)).productIds).toEqual([])
    await request(app).post(`/api/admin/products/${tile}/publish`).set(asAdmin())
    expect((await roomIn(m.body.id)).productIds).toEqual([tile])
  })
})

describe('reading a laid photograph at the right size', () => {
  it('turns a metro photographed lying down, and splits offset rows', async () => {
    const { fitRepeat } = await import('../src/ai/mockups.js')
    /* 75 × 300 metro photographed lying: repeat 683 across, 171 down. */
    expect(fitRepeat({ px: 683, py: 171, nx: 3, ny: 12 }, 75, 300)).toMatchObject({ w: 300, h: 75, nx: 3, ny: 12 })
    /* Penny rounds: rows line up every second row, so one repeat holds two. */
    expect(fitRepeat({ px: 144, py: 256, nx: 14, ny: 8 }, 25, 25)).toMatchObject({ w: 25, h: 25, nx: 14, ny: 16 })
    /* A plain grid stays as it is. */
    expect(fitRepeat({ px: 341, py: 683, nx: 6, ny: 3 }, 100, 200)).toMatchObject({ w: 100, h: 200, nx: 6, ny: 3 })
    /* Nothing that fits: read the old way, one tile upright. */
    expect(fitRepeat({ px: 300, py: 100, nx: 4, ny: 4 }, 600, 600)).toMatchObject({ w: 600, h: 600, nx: 4, ny: 4 })
  })
})

describe('reading the brief for room size and where each tile goes', () => {
  it('reads "10 x 10" beside "tile 1 for wall" as the room, and places tiles as told', async () => {
    const { surfacesFromBrief, placementsFor } = await import('../src/ai/mockups.js')
    const { roomFromBrief } = await import('../src/ai/roomSpec.js')
    const brief = 'Use these tiles to generate a bedroom with the size of 10 x 10  use tile 1 for wall, tile 2 for floor'
    expect(roomFromBrief(brief)).toMatchObject({ stated: true, label: '10 × 10 ft', widthM: 3, depthM: 3 })
    expect(placementsFor(['a', 'b'], {}, surfacesFromBrief(brief, 2)).map((p) => p.surface)).toEqual(['Walls', 'Floor'])
    expect(surfacesFromBrief('floor: tile 2, walls with tile 1', 2)).toEqual(['Walls', 'Floor'])
    expect(surfacesFromBrief('tile 2 on the feature wall', 2)).toEqual([undefined, 'Feature wall'])
    /* Nothing said: board order, as before. */
    expect(placementsFor(['a', 'b'], {}, surfacesFromBrief('a calm bedroom', 2)).map((p) => p.surface)).toEqual(['Floor', 'Walls'])
    /* A real tile size is still a tile size. */
    expect(roomFromBrief('a 10 x 10 ft bathroom with 1 x 1 ft floor tiles').label).toBe('10 × 10 ft')
  })
})
