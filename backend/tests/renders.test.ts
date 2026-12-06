import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  TT Moodboards: mockups made from a board of tiles.

  The AI provider is the local SAMPLE generator (IMAGE_AI_PROVIDER=mock): it
  takes the same inputs and returns a real picture, so everything after the
  model — drafts, regenerate, approve, TTMockup, Rendered Mockups, sharing and
  the PDF — is exercised without a paid call.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let adminToken: string
let ownerToken: string
const userIds: string[] = []
const renderIds: string[] = []
const mockupIds: string[] = []
const designIds: string[] = []
let tiles: string[] = []

const asAdmin = () => ({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test change' })
const asOwner = () => ({ Authorization: `Bearer ${ownerToken}`, 'X-Change-Reason': 'test change' })

const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 150, g: 140, b: 128 } } }).jpeg().toBuffer()

/*
  The USER says where each tile goes now (never board order). These tests
  stand for a user who put the tiles, in order, on the floor, the walls, the
  feature wall and accents — unless a test says otherwise.
*/
const ORDERED = ['Floor', 'Walls', 'Feature wall', 'Accents', 'Accents', 'Accents', 'Accents', 'Accents']
const assignInOrder = (ids: unknown) =>
  Array.isArray(ids) ? Object.fromEntries(ids.map((id, i) => [String(id), ORDERED[i]!])) : undefined

async function generate(auth: Record<string, string>, body: Record<string, unknown>) {
  const res = await request(app).post('/api/renders/generate').set(auth)
    .send('surfaces' in body ? body : { ...body, surfaces: assignInOrder(body.productIds) })
  if (res.status === 201) renderIds.push(res.body.id)
  return res
}

const assetIds = async () =>
  (await request(app).get('/api/assets?kind=room').set(asAdmin())).body.map((a: { storageKey: string }) => a.storageKey)

beforeAll(async () => {
  process.env.IMAGE_AI_PROVIDER = 'mock'
  for (const role of ['admin', 'owner'] as const) {
    const user = await createUser({
      email: `renders-${role}-${Date.now()}@hybrid.test`, password: PASSWORD, name: role, role,
    })
    userIds.push(user.id)
    const { token } = await createSession(user.id, 'vitest')
    if (role === 'admin') adminToken = token
    else ownerToken = token
  }
  const cat = await request(app).get('/api/catalogue').set(asAdmin())
  tiles = cat.body.products.slice(0, 3).map((p: { id: string }) => p.id)
})

afterAll(async () => {
  for (const id of renderIds) await request(app).delete(`/api/renders/${id}`).set(asAdmin()).catch(() => {})
  for (const id of mockupIds) await request(app).delete(`/api/admin/rooms/${id}`).set(asAdmin()).catch(() => {})
  for (const id of designIds) await request(app).delete(`/api/designs/${id}`).set(asAdmin()).catch(() => {})
  for (const id of userIds) await deleteUser(id).catch(() => {})
  delete process.env.IMAGE_AI_PROVIDER
})

describe('is the AI set up', () => {
  it('says so, naming the provider and never a key', async () => {
    const res = await request(app).get('/api/ai/status').set(asOwner())
    expect(res.body).toMatchObject({ configured: true, provider: 'mock', sample: true })
    expect(JSON.stringify(res.body)).not.toMatch(/key=|sk-/i)
  })

  it('refuses to generate, clearly, when no provider is set', async () => {
    process.env.IMAGE_AI_PROVIDER = ''
    const saved = { g: process.env.GEMINI_API_KEY, o: process.env.OPENAI_API_KEY }
    delete process.env.GEMINI_API_KEY
    delete process.env.OPENAI_API_KEY
    const res = await generate(asOwner(), { source: 'freestyle', productIds: tiles.slice(0, 1) })
    expect(res.status).toBe(503)
    expect(res.body.error).toMatch(/GEMINI_API_KEY or OPENAI_API_KEY/)
    process.env.IMAGE_AI_PROVIDER = 'mock'
    if (saved.g) process.env.GEMINI_API_KEY = saved.g
    if (saved.o) process.env.OPENAI_API_KEY = saved.o
  })
})

describe('one picture at a time', () => {
  it('refuses a second generation while the first is still being drawn', async () => {
    const body = { source: 'freestyle', productIds: tiles.slice(0, 1) }
    const [a, b] = await Promise.all([generate(asOwner(), body), generate(asOwner(), body)])
    expect([a.status, b.status].sort()).toEqual([201, 409])
    const refused = a.status === 409 ? a : b
    expect(refused.body.error).toMatch(/already being made/)

    /* And lets the next one through once the first is done. */
    const next = await generate(asOwner(), body)
    expect(next.status).toBe(201)
  })
})

describe('Free Style', () => {
  it('keeps every generated picture in Rendered Mockups at once, saying which tile went where', async () => {
    const res = await generate(asOwner(), {
      source: 'freestyle', productIds: tiles.slice(0, 2), description: 'A bright bathroom',
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ status: 'saved', source: 'freestyle', sample: true, name: 'Free Style mockup' })
    expect(res.body.placements).toEqual([
      { surface: 'Floor', productId: tiles[0] }, { surface: 'Walls', productId: tiles[1] },
    ])
    expect(await assetIds()).toContain(res.body.imageKey)

    /* It is a Rendered Mockup already — nothing to approve first. */
    const listed = await request(app).get('/api/renders').set(asOwner())
    expect(listed.body.some((r: { id: string }) => r.id === res.body.id)).toBe(true)

    /* It can still be given a name. */
    const named = await request(app).post(`/api/renders/${res.body.id}/approve`).set(asOwner()).send({ name: 'Bright bathroom' })
    expect(named.body).toMatchObject({ destination: 'rendered', render: { status: 'saved', name: 'Bright bathroom' } })

    /* Free Style never becomes a 360° room, and never goes to TTMockup. */
    expect((await request(app).post(`/api/renders/${res.body.id}/approve`).set(asOwner())
      .send({ showroom: { category: 'Bathroom' } })).status).toBe(400)
    expect((await request(app).post(`/api/renders/${res.body.id}/approve`).set(asAdmin())
      .send({ ttmockup: { name: 'X', category: 'Bathroom' } })).status).toBe(400)
  })

  it('keeps the size chosen on the board with the tile it was chosen for', async () => {
    const res = await generate(asOwner(), {
      source: 'freestyle', productIds: tiles.slice(0, 3), description: 'A bathroom',
      /* one real choice, one that is not a size, one for a tile not on the board */
      sizes: { [tiles[1]!]: '300 x 600', [tiles[2]!]: 'huge', 'not-on-the-board': '100x100' },
    })
    expect(res.status).toBe(201)
    expect(res.body.placements).toEqual([
      { surface: 'Floor', productId: tiles[0] },
      { surface: 'Walls', productId: tiles[1], size: '300x600' },
      { surface: 'Feature wall', productId: tiles[2] },
    ])
  })

  it('regenerating adds another picture and keeps the first', async () => {
    const first = await generate(asOwner(), { source: 'freestyle', productIds: tiles.slice(0, 2) })
    const swapped = await generate(asOwner(), {
      source: 'freestyle', productIds: [tiles[1], tiles[0]], replaces: first.body.id,
    })
    expect(swapped.body.placements[0]).toEqual({ surface: 'Floor', productId: tiles[1] })
    expect((await request(app).get(`/api/renders/${first.body.id}`).set(asOwner())).status).toBe(200)
    expect(await assetIds()).toContain(first.body.imageKey)
    const listed = (await request(app).get('/api/renders').set(asOwner())).body.map((r: { id: string }) => r.id)
    expect(listed).toEqual(expect.arrayContaining([first.body.id, swapped.body.id]))
  })

  it('refuses a tile that is not in the showroom, and too many tiles', async () => {
    const ghost = await generate(asOwner(), { source: 'freestyle', productIds: ['p-not-a-tile'] })
    expect(ghost.status).toBe(400)
    expect(ghost.body.error).toMatch(/p-not-a-tile/)
    const many = await generate(asOwner(), { source: 'freestyle', productIds: Array(9).fill(tiles[0]) })
    expect(many.status).toBe(400)
  })
})

describe('Try IVA Custom', () => {
  it('needs the room photo, and builds on it', async () => {
    const without = await generate(asOwner(), { source: 'iva', productIds: tiles.slice(0, 1) })
    expect(without.status).toBe(400)
    expect(without.body.error).toMatch(/photo of the room/i)

    /* A phone photo only has to be workable — 1200px is fine, 600px is not. */
    const small = await request(app).post('/api/renders/room-photo').set(asOwner())
      .attach('file', await jpeg(600, 400), { filename: 'tiny.jpg' })
    expect(small.status).toBe(400)
    expect(small.body.error).toMatch(/room photo/i)
    const room = await request(app).post('/api/renders/room-photo').set(asOwner())
      .attach('file', await jpeg(1200, 900), { filename: 'my-room.jpg' })
    expect(room.status).toBe(201)

    const made = await generate(asOwner(), {
      source: 'iva', productIds: tiles.slice(0, 2), roomImageKey: room.body.storageKey,
      description: 'Finish this bare room as a living room',
    })
    expect(made.status).toBe(201)
    expect(made.body.roomImageKey).toBe(room.body.storageKey)

    /* The room photo goes with the last mockup made from it. */
    await request(app).delete(`/api/renders/${made.body.id}`).set(asOwner())
    expect(await assetIds()).not.toContain(room.body.storageKey)
  })
})

describe('Moodboards are for admins; TTMockup is optional', () => {
  it('only an admin may save a moodboard', async () => {
    const board = {
      kind: 'moodboard', name: 'Test board',
      items: tiles.map((productId, i) => ({ id: `i${i}`, kind: 'material', productId, x: i * 10, y: 0, w: 10, h: 10, rot: 0, z: i })),
    }
    expect((await request(app).post('/api/designs').set(asOwner()).send(board)).status).toBe(403)
    const made = await request(app).post('/api/designs').set(asAdmin()).send(board)
    expect(made.status).toBe(201)
    designIds.push(made.body.id)
    expect((await request(app).delete(`/api/designs/${made.body.id}`).set(asOwner())).status).toBe(403)

    /* Free Style designs stay anyone's. */
    const free = await request(app).post('/api/designs').set(asOwner()).send({ ...board, kind: 'freestyle' })
    expect(free.status).toBe(201)
    designIds.push(free.body.id)
  })

  it('a moodboard mockup stays in Rendered Mockups, and goes to TTMockup only when asked', async () => {
    expect((await generate(asOwner(), { source: 'moodboard', productIds: tiles })).status).toBe(403)

    const draft = await generate(asAdmin(), { source: 'moodboard', productIds: tiles, description: 'A warm kitchen' })
    expect(draft.status).toBe(201)

    expect(draft.body).toMatchObject({ status: 'saved', source: 'moodboard' })
    /* Kept, and not in TTMockup, until someone says so. */
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin()).send({})
    expect(kept.body).toMatchObject({ destination: 'rendered', mockupId: null })

    const noCategory = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ ttmockup: { name: 'AI Kitchen' } })
    expect(noCategory.status).toBe(400)

    const approved = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ ttmockup: { name: 'AI Kitchen', category: 'Kitchen' } })
    expect(approved.status).toBe(200)
    expect(approved.body.destination).toBe('rendered')
    mockupIds.push(approved.body.mockupId)
    /* Asked twice, it is not added twice. */
    expect((await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ ttmockup: { name: 'AI Kitchen', category: 'Kitchen' } })).status).toBe(409)

    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const mockup = cat.body.rooms.find((r: { id: string }) => r.id === approved.body.mockupId)
    expect(mockup).toMatchObject({ name: 'AI Kitchen', category: 'Kitchen', productIds: tiles })
    /* TTMockup holds its own copy; the picture is still a Rendered Mockup. */
    expect(mockup.renderKey).toBeTruthy()
    expect(mockup.renderKey).not.toBe(draft.body.imageKey)
    const still = await request(app).get(`/api/renders/${draft.body.id}`).set(asAdmin())
    expect(still.body).toMatchObject({ status: 'saved', mockupId: approved.body.mockupId })
  })
})

describe('a Moodboard on the client room', () => {
  it('builds on an uploaded room photo, like Free Style, and keeps the picture', async () => {
    const room = await request(app).post('/api/renders/room-photo').set(asAdmin())
      .attach('file', await jpeg(1200, 900), { filename: 'room.jpg' })
    expect(room.status).toBe(201)
    const made = await generate(asAdmin(), {
      source: 'moodboard', productIds: tiles.slice(0, 2), roomImageKey: room.body.storageKey, description: 'Finish this room',
    })
    expect(made.status).toBe(201)
    expect(made.body).toMatchObject({ source: 'moodboard', status: 'saved', roomImageKey: room.body.storageKey })
    /* A Sales person still cannot make a Moodboard mockup. */
    expect((await generate(asOwner(), { source: 'moodboard', productIds: tiles.slice(0, 2), roomImageKey: room.body.storageKey })).status).toBe(403)
  })
})

describe('sharing a rendered mockup', () => {
  it('puts the picture and its tiles in the page and the PDF', async () => {
    const draft = await generate(asOwner(), { source: 'freestyle', productIds: tiles.slice(0, 2) })

    await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asOwner()).send({ name: 'Shared mockup' })
    const share = await request(app).post('/api/share').set(asOwner()).send({
      title: 'Board and mockups',
      sections: [
        { kind: 'design', design: { kind: 'moodboard', name: 'Board', items: [] } },
        { kind: 'render', renderId: draft.body.id },
      ],
    })
    expect(share.status).toBe(200)

    const id = share.body.id
    const page = await request(app).get(`/s/${id}`)
    expect(page.text).toContain('Shared mockup')
    expect(page.text).toContain(`/assets/${draft.body.imageKey}/full.webp`)

    const pdf = await request(app).get(`/s/${id}/pdf`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect(pdf.status).toBe(200)
    const body = pdf.body as Buffer
    expect(body.subarray(0, 4).toString()).toBe('%PDF')
    /* An embedded picture makes the document far larger than text alone. */
    expect(body.length).toBeGreaterThan(40_000)
  })
})

/* ------------------------------------------------ where the tiles go, said by the user */

describe('tile assignments are the user’s, never board order', () => {
  const allTiles = async (n: number) =>
    (await request(app).get('/api/catalogue').set(asAdmin())).body.products.slice(0, n).map((p: { id: string }) => p.id) as string[]

  it('never refuses: a tile the words leave out goes where the admin lays it', async () => {
    const ids = await allTiles(2)
    const res = await generate(asOwner(), { source: 'freestyle', productIds: ids, surfaces: {}, description: 'A bathroom' })
    expect(res.status).toBe(201)
    expect(res.body.placements.every((p: { surface: string }) => p.surface)).toBe(true)
  })

  it('lays two tiles together on one surface when the customer asks for both', async () => {
    const ids = await allTiles(2)
    const res = await generate(asOwner(), { source: 'freestyle', productIds: ids, surfaces: { [ids[0]!]: 'Floor', [ids[1]!]: 'Floor' }, description: 'A hall' })
    expect(res.status).toBe(201)
    expect(res.body.placements.map((p: { surface: string }) => p.surface)).toEqual(['Floor', 'Floor'])
  })

  it('lays the FIRST tile on the wall when the user says so', async () => {
    const ids = await allTiles(2)
    const res = await generate(asOwner(), { source: 'freestyle', productIds: ids, surfaces: { [ids[0]!]: 'Walls', [ids[1]!]: 'Floor' }, description: 'A hall' })
    expect(res.status).toBe(201)
    expect(res.body.placements).toEqual([{ surface: 'Walls', productId: ids[0] }, { surface: 'Floor', productId: ids[1] }])
  })

  it('takes the brief’s own words for a tile the tray left open', async () => {
    const ids = await allTiles(2)
    const res = await generate(asOwner(), { source: 'freestyle', productIds: ids, surfaces: { [ids[0]!]: 'Floor' }, description: 'A bathroom, tile 2 on the left wall' })
    expect(res.status).toBe(201)
    expect(res.body.placements[1]).toEqual({ surface: 'Left wall', productId: ids[1] })
  })

  it('keeps five tiles apart, each with its own reference ID and surface', async () => {
    const ids = await allTiles(5)
    expect(ids.length).toBe(5)
    const surfaces = { [ids[0]!]: 'Floor', [ids[1]!]: 'Left wall', [ids[2]!]: 'Right wall', [ids[3]!]: 'Feature wall', [ids[4]!]: 'Accents' }
    const res = await generate(asOwner(), { source: 'freestyle', productIds: ids, surfaces, description: 'A large bathroom' })
    expect(res.status).toBe(201)
    expect(res.body.tiles.map((t: { refId: string }) => t.refId.split(' ')[0])).toEqual(['T1', 'T2', 'T3', 'T4', 'T5'])
    expect(res.body.tiles.map((t: { productId: string; surface: string }) => [t.productId, t.surface]))
      .toEqual(ids.map((id) => [id, surfaces[id]]))
    /* Accents are placed by the AI, not the layout: flagged for a look, not reported as matched. */
    expect(res.body.tiles[4].flagged).toBeTruthy()
    expect(res.body.tiles[4].realTexture).toBe(false)
    /* The sample picture is not a real composite, and says why. */
    expect(res.body.texture).toMatchObject({ method: 'none', reason: 'sample picture' })
  })
})
