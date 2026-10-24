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
const asOwner = () => ({ Authorization: `Bearer ${ownerToken}` })

const jpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 150, g: 140, b: 128 } } }).jpeg().toBuffer()

async function generate(auth: Record<string, string>, body: Record<string, unknown>) {
  const res = await request(app).post('/api/renders/generate').set(auth).send(body)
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
  it('makes a draft that says which tile went where, and keeps it only when approved', async () => {
    const res = await generate(asOwner(), {
      source: 'freestyle', productIds: tiles.slice(0, 2), description: 'A bright bathroom',
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ status: 'draft', source: 'freestyle', sample: true })
    expect(res.body.placements).toEqual([
      { surface: 'Floor', productId: tiles[0] }, { surface: 'Walls', productId: tiles[1] },
    ])
    expect(await assetIds()).toContain(res.body.imageKey)

    /* A draft is not a Rendered Mockup. */
    const before = await request(app).get('/api/renders').set(asOwner())
    expect(before.body.some((r: { id: string }) => r.id === res.body.id)).toBe(false)

    const kept = await request(app).post(`/api/renders/${res.body.id}/approve`).set(asOwner()).send({})
    expect(kept.body).toMatchObject({ destination: 'rendered', render: { status: 'saved', name: 'Free Style mockup' } })
    const after = await request(app).get('/api/renders').set(asOwner())
    expect(after.body.some((r: { id: string }) => r.id === res.body.id)).toBe(true)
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

  it('regenerating replaces the preview and deletes the old picture', async () => {
    const first = await generate(asOwner(), { source: 'freestyle', productIds: tiles.slice(0, 2) })
    const swapped = await generate(asOwner(), {
      source: 'freestyle', productIds: [tiles[1], tiles[0]], replaces: first.body.id,
    })
    expect(swapped.body.placements[0]).toEqual({ surface: 'Floor', productId: tiles[1] })
    expect((await request(app).get(`/api/renders/${first.body.id}`).set(asOwner())).status).toBe(404)
    expect(await assetIds()).not.toContain(first.body.imageKey)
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

describe('Moodboards are for admins, and their mockups go to TTMockup', () => {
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

  it('an approved moodboard mockup becomes a TTMockup mockup with its tiles', async () => {
    expect((await generate(asOwner(), { source: 'moodboard', productIds: tiles })).status).toBe(403)

    const draft = await generate(asAdmin(), { source: 'moodboard', productIds: tiles, description: 'A warm kitchen' })
    expect(draft.status).toBe(201)

    const noCategory = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ name: 'AI Kitchen' })
    expect(noCategory.status).toBe(400)

    const approved = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ name: 'AI Kitchen', category: 'Kitchen' })
    expect(approved.body.destination).toBe('ttmockup')
    mockupIds.push(approved.body.mockupId)

    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const mockup = cat.body.rooms.find((r: { id: string }) => r.id === approved.body.mockupId)
    expect(mockup).toMatchObject({ name: 'AI Kitchen', category: 'Kitchen', renderKey: draft.body.imageKey, productIds: tiles })
    expect((await request(app).get(`/api/renders/${draft.body.id}`).set(asAdmin())).status).toBe(404)
  })
})

describe('sharing a rendered mockup', () => {
  it('puts the picture and its tiles in the page and the PDF', async () => {
    const draft = await generate(asOwner(), { source: 'freestyle', productIds: tiles.slice(0, 2) })

    /* Not before it is kept. */
    const early = await request(app).post('/api/share').set(asOwner())
      .send({ title: 'Mockups', sections: [{ kind: 'render', renderId: draft.body.id }] })
    expect(early.status).toBe(400)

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
