import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'
import { tileFacts } from '../src/share/boards.js'
import * as cache from '../src/repo/cache.js'

/*
  The owner's October rules, end to end through the real routes:

    · moodboards are numbered, and a number is never reused;
    · an approved mockup can join TT Virtual Showroom — a room with its own
      360° made from the same picture and tiles (the SAMPLE generator stands
      in for the model, IMAGE_AI_PROVIDER=mock);
    · deleting a tile deletes everything built on it — mockups, showroom
      rooms, rendered mockups and whole boards — and an iPad cannot push a
      deleted board back;
    · the shared PDF names a tile by its code alone.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let adminToken = ''
let ownerToken = ''
let ownerId = ''
const userIds: string[] = []
const designIds: string[] = []
let collectionId = ''

const asAdmin = () => ({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test change' })
const asOwner = () => ({ Authorization: `Bearer ${ownerToken}`, 'X-Change-Reason': 'test change' })
const material = (productId: string, z = 0) => ({ id: `it-${productId}-${z}`, kind: 'material', productId, x: 0.1, y: 0.1, w: 0.3, h: 0.3, z, rotation: 0 })

async function waitFor<T>(fn: () => Promise<T | null>, ms = 30_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > until) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 250))
  }
}

beforeAll(async () => {
  process.env.IMAGE_AI_PROVIDER = 'mock'
  for (const role of ['admin', 'owner'] as const) {
    const user = await createUser({ email: `studio-${role}-${Date.now()}@hybrid.test`, password: PASSWORD, name: role, role })
    userIds.push(user.id)
    const { token } = await createSession(user.id, 'vitest')
    if (role === 'admin') adminToken = token
    else { ownerToken = token; ownerId = user.id }
  }
  collectionId = (await request(app).get('/api/catalogue').set(asAdmin())).body.collections[0].id
})

afterAll(async () => {
  for (const id of designIds) await request(app).delete(`/api/designs/${id}`).set(asAdmin()).catch(() => {})
  for (const id of userIds) await deleteUser(id).catch(() => {})
})

describe('moodboard numbers', () => {
  it('numbers each new moodboard after the highest, and never reuses one', async () => {
    const tile = (await request(app).get('/api/catalogue').set(asAdmin())).body.products[0].id
    const make = async (name: string) => {
      const res = await request(app).post('/api/designs').set(asAdmin())
        .send({ kind: 'moodboard', name, items: [material(tile)] })
      expect(res.status).toBe(201)
      designIds.push(res.body.id)
      return res.body as { id: string; number: number }
    }
    const a = await make('Numbered A')
    const b = await make('Numbered B')
    expect(b.number).toBe(a.number + 1)

    await request(app).delete(`/api/designs/${b.id}`).set(asAdmin())
    const c = await make('Numbered C')
    expect(c.number).toBe(b.number + 1)

    /* And the catalogue carries the number to the app. */
    const board = (await request(app).get('/api/catalogue').set(asAdmin())).body.moodboards
      .find((m: { id: string }) => m.id === a.id)
    expect(board.number).toBe(a.number)
  })

  it('a Free Style board has no number', async () => {
    const tile = (await request(app).get('/api/catalogue').set(asAdmin())).body.products[0].id
    const res = await request(app).post('/api/designs').set(asOwner())
      .send({ kind: 'freestyle', name: 'Mine', items: [material(tile)] })
    designIds.push(res.body.id)
    expect(res.body.number ?? null).toBeNull()
  })
})

describe('a deleted tile takes everything built on it', () => {
  it('deletes its mockups, showroom rooms, rendered mockups and boards — and refuses a stale board', async () => {
    /* A tile of our own, and things built on it. */
    const made = await request(app).post('/api/admin/products').set(asAdmin()).send({
      name: 'Cascade Tile', code: `CASC-${Date.now().toString(36)}`, collectionId,
      type: 'Porcelain', finish: 'Matt', colour: 'Grey', size: '600x600', thickness: '9mm', status: 'published',
    })
    expect(made.status).toBe(201)
    const tile = made.body.id as string

    const mockup = await request(app).post('/api/admin/rooms').set(asAdmin())
      .send({ name: 'Cascade mockup', category: 'Bathroom', description: '', productIds: [tile] })
    expect(mockup.status).toBe(201)

    const board = await request(app).post('/api/designs').set(asAdmin())
      .send({ kind: 'moodboard', name: 'Cascade board', items: [material(tile)] })
    const free = await request(app).post('/api/designs').set(asOwner())
      .send({ kind: 'freestyle', name: 'Cascade free', items: [material(tile)] })

    /* A Moodboard mockup, sent INTO the showroom by an admin. */
    const draft = await request(app).post('/api/renders/generate').set(asAdmin())
      .send({ source: 'moodboard', productIds: [tile], surfaces: { [tile]: 'Floor' }, description: 'A calm bathroom' })
    expect(draft.status).toBe(201)
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ name: 'Cascade render', showroom: { category: 'Bathroom', name: 'Cascade room' } })
    expect(kept.status).toBe(200)
    expect(kept.body.destination).toBe('rendered')
    const roomId = kept.body.showroomRoomId as string
    expect(roomId).toBeTruthy()

    /* Its 360° is made in the background — from the same picture and tiles. */
    const ready = await waitFor(async () => {
      const list = await request(app).get('/api/showroom/rooms').set(asOwner())
      const r = list.body.find((x: { id: string }) => x.id === roomId)
      return r && r.status !== 'generating' ? r : null
    })
    expect(ready.status, ready.error).toBe('ready')
    expect(ready.panoKey).toBeTruthy()
    expect(ready.category).toBe('Bathroom')
    expect(ready.createdBy).toBeTruthy()
    /* Made without a saved board: the room says so rather than guessing one. */
    expect(ready.boardId ?? null).toBeNull()
    expect(ready.board).toBeNull()

    /* The admin is told what goes. */
    const refs = await request(app).get(`/api/admin/products/${tile}/references`).set(asAdmin())
    expect(refs.body.mockups.map((m: { id: string }) => m.id)).toContain(mockup.body.id)
    expect(refs.body.showroomRooms.map((m: { id: string }) => m.id)).toContain(roomId)
    expect(refs.body.renders.map((m: { id: string }) => m.id)).toContain(draft.body.id)
    expect(refs.body.moodboards.map((m: { id: string }) => m.id)).toContain(board.body.id)
    expect(refs.body.freestyle.map((m: { id: string }) => m.id)).toContain(free.body.id)

    expect((await request(app).delete(`/api/admin/products/${tile}`).set(asAdmin())).status).toBe(200)

    expect((await request(app).get(`/api/designs/${board.body.id}`).set(asAdmin())).status).toBe(404)
    expect((await request(app).get(`/api/designs/${free.body.id}`).set(asOwner())).status).toBe(404)
    expect((await request(app).get(`/api/renders/${draft.body.id}`).set(asOwner())).status).toBe(404)
    const rooms = (await request(app).get('/api/showroom/rooms').set(asOwner())).body
    expect(rooms.map((r: { id: string }) => r.id)).not.toContain(roomId)
    const mockups = (await request(app).get('/api/catalogue').set(asAdmin())).body.rooms
    expect(mockups.map((r: { id: string }) => r.id)).not.toContain(mockup.body.id)

    /* An iPad that was offline cannot push the deleted board back. */
    const stale = await request(app).put(`/api/designs/${free.body.id}`).set(asOwner())
      .send({ kind: 'freestyle', name: 'Cascade free', items: [material(tile)] })
    expect(stale.status).toBe(410)
  }, 60_000)
})

describe('TT Virtual Showroom rooms', () => {
  it('carries the board it was made from, found by id', async () => {
    const tile = (await request(app).get('/api/catalogue').set(asAdmin())).body.products[0].id
    const board = await request(app).post('/api/designs').set(asAdmin())
      .send({ kind: 'moodboard', name: 'Board for a room', items: [material(tile)] })
    designIds.push(board.body.id)
    const draft = await request(app).post('/api/renders/generate').set(asAdmin())
      .send({ source: 'moodboard', productIds: [tile], surfaces: { [tile]: 'Floor' }, description: 'A hall', boardId: board.body.id })
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ ttmockup: { name: 'Board room', category: 'Hall' }, showroom: { category: 'Other' } })
    expect(kept.status).toBe(200)
    /* Asked a second time, nothing more is added. */
    expect((await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ ttmockup: { name: 'Board room', category: 'Hall' }, showroom: { category: 'Other' } })).status).not.toBe(200)
    const room = (await request(app).get('/api/showroom/rooms').set(asAdmin())).body
      .find((r: { id: string }) => r.id === kept.body.showroomRoomId)
    expect(room.boardId).toBe(board.body.id)
    expect(room.board).toMatchObject({ id: board.body.id, kind: 'moodboard', name: 'Board for a room', number: board.body.number, productIds: [tile] })
    const rooms = (await request(app).get('/api/showroom/rooms').set(asAdmin())).body
    expect(rooms.filter((r: { name: string }) => r.name === room.name).length).toBe(1)
    await request(app).delete(`/api/showroom/rooms/${room.id}`).set(asAdmin())
    await request(app).delete(`/api/admin/rooms/${kept.body.mockupId}`).set(asAdmin())
    await request(app).delete(`/api/renders/${draft.body.id}`).set(asAdmin())
  }, 60_000)

  it('is never added unless asked, and never from Free Style', async () => {
    const tile = (await request(app).get('/api/catalogue').set(asAdmin())).body.products[0].id
    const before = (await request(app).get('/api/showroom/rooms').set(asOwner())).body.length
    const draft = await request(app).post('/api/renders/generate').set(asOwner())
      .send({ source: 'freestyle', productIds: [tile], surfaces: { [tile]: 'Floor' }, description: 'A kitchen' })
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asOwner()).send({})
    expect(kept.body.showroomRoomId ?? null).toBeNull()
    expect((await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asOwner())
      .send({ showroom: { category: 'Kitchen' } })).status).toBe(400)
    expect((await request(app).get('/api/showroom/rooms').set(asOwner())).body.length).toBe(before)
    await request(app).delete(`/api/renders/${draft.body.id}`).set(asOwner())
  })

  it('needs a login to list, and the maker or an Admin to remove', async () => {
    expect((await request(app).get('/api/showroom/rooms')).status).toBe(401)
    const tile = (await request(app).get('/api/catalogue').set(asAdmin())).body.products[0].id
    const draft = await request(app).post('/api/renders/generate').set(asAdmin())
      .send({ source: 'moodboard', productIds: [tile], surfaces: { [tile]: 'Floor' }, description: 'A living room' })
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ showroom: { category: 'Living room' } })
    const roomId = kept.body.showroomRoomId
    await waitFor(async () => {
      const r = (await request(app).get('/api/showroom/rooms').set(asAdmin())).body.find((x: { id: string }) => x.id === roomId)
      return r && r.status !== 'generating' ? r : null
    })
    /* Someone else's room: a Sales person may not remove it. */
    expect((await request(app).delete(`/api/showroom/rooms/${roomId}`).set(asOwner())).status).toBe(403)
    expect((await request(app).delete(`/api/showroom/rooms/${roomId}`).set(asAdmin())).status).toBe(200)
    await request(app).delete(`/api/renders/${draft.body.id}`).set(asAdmin())
  }, 60_000)
})

describe('sharing a room from TT Virtual Showroom', () => {
  it('shares its picture and tiles as a mockup — tiles by code — and survives the room being removed', async () => {
    const cat = await request(app).get('/api/catalogue').set(asAdmin())
    const tile = cat.body.products[0] as { id: string; code: string; name: string }

    const draft = await request(app).post('/api/renders/generate').set(asAdmin())
      .send({ source: 'moodboard', productIds: [tile.id], surfaces: { [tile.id]: 'Floor' }, description: 'A calm hall' })
    expect(draft.status).toBe(201)
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ name: 'Shareable hall', showroom: { category: 'Hall', name: 'Shareable hall room' } })
    expect(kept.status).toBe(200)
    const roomId = kept.body.showroomRoomId as string
    expect(roomId).toBeTruthy()
    await waitFor(async () => {
      const list = await request(app).get('/api/showroom/rooms').set(asOwner())
      const r = list.body.find((x: { id: string }) => x.id === roomId)
      return r && r.status !== 'generating' ? r : null
    })

    const shared = await request(app).post('/api/share').set(asOwner())
      .send({ title: tile.code, sections: [{ kind: 'showroom', roomId }] })
    expect(shared.status, JSON.stringify(shared.body)).toBeLessThan(300)
    expect(shared.body.id).toMatch(/^[a-z]{12}$/)

    const page = await request(app).get(`/s/${shared.body.id}`)
    expect(page.status).toBe(200)
    expect(page.text).toContain('Shareable hall room')
    expect(page.text).toContain(tile.code)
    const at = page.text.indexOf(tile.name)
    expect(at, at < 0 ? '' : `name found: …${page.text.slice(Math.max(0, at - 160), at + 60)}…`).toBe(-1)

    const pdf = await request(app).get(`/s/${shared.body.id}/pdf`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect(pdf.status).toBe(200)
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')

    /* Remove the room: it cannot be shared again, and an existing link still opens. */
    const gone = await request(app).delete(`/api/showroom/rooms/${roomId}`).set(asAdmin()).send({})
    expect(gone.status).toBeLessThan(300)
    const again = await request(app).post('/api/share').set(asOwner())
      .send({ sections: [{ kind: 'showroom', roomId }] })
    expect(again.status).toBe(400)
    expect(again.body.error).toMatch(/no longer in the showroom/)
    expect((await request(app).get(`/s/${shared.body.id}`)).status).toBe(200)
  })

  it('refuses a made-up room id at creation', async () => {
    const res = await request(app).post('/api/share').set(asOwner())
      .send({ sections: [{ kind: 'showroom', roomId: 'sr-doesnotexist' }] })
    expect(res.status).toBe(400)
  })
})

describe('the shared PDF names tiles by code', () => {
  it('gives the PDF a tile by its code, and the web page by its name', async () => {
    const p = cache.catalogueSnapshot().products[0]!
    expect(tileFacts([p.id], { codeOnly: true })[0]!.title).toBe(p.code)
    expect(tileFacts([p.id])[0]!.title).toBe(p.name)
  })
})
