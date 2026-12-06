import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'
import { analyseRoom, localAnalysis, type RoomAnalysis } from '../src/ai/roomAnalysis.js'
import { buildPanoramaBrief, PROMPT_VERSION } from '../src/ai/panoramaPrompt.js'
import { validatePanorama } from '../src/ai/panoramaValidate.js'
import { panoRoomFrom, PANO_ROOM } from '../src/ai/tileStage.js'
import { imageCostUsd } from '../src/showroom/panoramaRuns.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  THE IMAGE-TO-360° PIPELINE: analysis → reconstruction → validation, each
  stage on the room and every attempt in the run log. The model is the mock
  (IMAGE_AI_PROVIDER=mock): these check the pipeline's own logic, never the
  quality of a real model's picture — that is what npm run eval:360 is for.
*/

/* A 2:1 test panorama: a different, non-repeating scene in each direction. */
async function panorama(w = 2048, fill?: (x: number, y: number) => [number, number, number]) {
  const h = w / 2
  const data = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fill ? fill(x, y) : [
      (Math.sin(x / 37) * 60 + Math.cos(y / 23) * 40 + 128) | 0,
      ((x * 7 + y * 3) % 200) + 30,
      (Math.sin((x * x) / 9000 + y / 50) * 70 + 120) | 0,
    ]
    const i = (y * w + x) * 3
    data[i] = r; data[i + 1] = g; data[i + 2] = b
  }
  return { data, width: w, height: h, channels: 3 }
}

describe('room analysis', () => {
  it('reads a picture locally when no vision model is used, and says why', async () => {
    const img = await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 230, g: 200, b: 160 } } }).png().toBuffer()
    const a = await localAnalysis(img, 'Bathroom', 'testing')
    expect(a.source).toBe('local')
    expect(a.note).toBe('testing')
    expect(a.palette[0]).toBe('#e6c8a0')
    expect(a.lighting.warmth).toBe('warm')
    /* A bathroom is drawn in a bathroom-sized box, not the default hall. */
    expect(a.geometry.widthM).toBeLessThan(PANO_ROOM.halfW * 2)
  })

  it('never calls a vision model with the mock provider', async () => {
    const before = process.env.IMAGE_AI_PROVIDER
    process.env.IMAGE_AI_PROVIDER = 'mock'
    const img = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#888' } }).png().toBuffer()
    const a = await analyseRoom(img, { category: 'Kitchen' })
    expect(a.source).toBe('local')
    expect(a.note).toMatch(/mock/)
    process.env.IMAGE_AI_PROVIDER = before
  })

  it('clamps an estimated room to one a camera can stand in', () => {
    const tiny = panoRoomFrom({ widthM: 0.5, depthM: 40, heightM: 9, cameraHeightM: 3 })
    expect(tiny.halfW).toBe(1.2)
    expect(tiny.halfD).toBe(5)
    expect(tiny.height).toBe(4.5)
    expect(tiny.eye).toBe(1.7)
    expect(panoRoomFrom(undefined)).toEqual(PANO_ROOM)
  })
})

describe('the 360° brief', () => {
  const tile = (o: Partial<ApiProduct>): ApiProduct => ({
    id: 't', name: 'Tile', code: 'TE-1', collectionId: 'c', brand: '', category: '', pattern: '',
    type: 'Tile', finish: 'Matt', colour: 'Ivory', size: '600x600', thickness: '', description: '',
    sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '', ...o,
  })
  const analysis: RoomAnalysis = {
    version: 'x', source: 'vision', roomType: 'Bathroom', style: 'warm minimal',
    summary: 'a compact bathroom with a floating vanity', palette: ['#eeeeee'],
    surfaces: { floor: 'large ivory tiles', walls: 'ivory tiles', featureWall: 'green zellige', ceiling: 'white' },
    furniture: [{ item: 'floating vanity', position: 'against the back wall' }],
    openings: [{ kind: 'window', wall: 'left', note: 'frosted' }],
    lighting: { direction: 'left', warmth: 'warm', notes: '' },
    geometry: { widthM: 2.6, depthM: 3, heightM: 2.6, cameraHeightM: 1.5, fovDeg: 70 },
    unseen: { left: 'a walk-in shower', right: 'a towel rail', behind: 'the door', ceiling: 'recessed lights' },
  }

  it('is written for this room: what to keep, what to build on each side, and what to avoid', () => {
    const b = buildPanoramaBrief({ category: 'Bathroom', analysis, placed: [{ surface: 'Floor', product: tile({ name: 'Ivory' }) }] })
    expect(b.version).toBe(PROMPT_VERSION)
    expect(b.prompt).toContain('REFERENCE IMAGE 2 IS THE APPROVED PHOTOGRAPH')
    expect(b.prompt).toContain('floating vanity (against the back wall)')
    expect(b.prompt).toContain('window on the left wall — frosted')
    expect(b.prompt).toContain('- Left wall: a walk-in shower')
    expect(b.prompt).toContain('A bathroom: continue it with the fixtures')
    expect(b.prompt).toContain('"Ivory" — reference image 3')
    expect(b.parts.avoid).toMatch(/^AVOID \(negative prompt\)/)
    expect(b.prompt).toMatch(/do not stretch, mirror, repeat or tile reference image 2/)
  })

  it('differs by room: a kitchen is not asked for bathroom fixtures', () => {
    const b = buildPanoramaBrief({ category: 'Kitchen', analysis: null, placed: [] })
    expect(b.prompt).toContain('A kitchen: continue the run of cabinets')
    expect(b.prompt).not.toContain('A bathroom')
  })
})

describe('panorama validation', () => {
  it('passes a varied, correctly shaped panorama', async () => {
    const v = await validatePanorama({ raw: await panorama(), seamRaw: 2 })
    expect(v.failures).toEqual([])
    expect(v.ok).toBe(true)
    expect(v.metrics.ratio).toBe(2)
  })

  it('rejects a picture that is not 2:1', async () => {
    const raw = await panorama()
    const v = await validatePanorama({ raw: { ...raw, height: raw.height * 2, data: Buffer.concat([raw.data, raw.data]) } })
    expect(v.failures).toContain('projection')
  })

  it('rejects the source mirrored round the sphere', async () => {
    const half = await panorama(2048)
    const v = await validatePanorama({
      raw: await panorama(2048, (x, y) => {
        const sx = x < 1024 ? x : 2047 - x
        const i = (y * 2048 + sx) * 3
        return [half.data[i]!, half.data[i + 1]!, half.data[i + 2]!]
      }),
    })
    expect(v.failures).toContain('duplicate')
  })

  it('rejects black gaps', async () => {
    const v = await validatePanorama({ raw: await panorama(2048, (x, y) => (x > 1600 && y > 200 && y < 800 ? [0, 0, 0] : [(x * 3) % 255, (y * 5) % 255, ((x + y) * 7) % 255])) })
    expect(v.failures).toContain('blank')
  })

  it('rejects a straight-ahead view that has nothing to do with the approved picture', async () => {
    const original = await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 250, g: 20, b: 20 } } }).png().toBuffer()
    const v = await validatePanorama({ raw: await panorama(2048, () => [20, 40, 230]), original })
    expect(v.failures).toContain('consistency')
  })
})

describe('cost from the provider’s own token count', () => {
  it('prices text, image input and image output separately', () => {
    expect(imageCostUsd({ inputTextTokens: 1_000_000, inputImageTokens: 0, outputTokens: 0 })).toBeCloseTo(5)
    expect(imageCostUsd({ inputTextTokens: 0, inputImageTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(38)
    expect(imageCostUsd(undefined)).toBeNull()
  })
})

describe('the 360° job, end to end', () => {
  const PASSWORD = 'a-perfectly-reasonable-passphrase'
  let adminToken = ''
  let salesToken = ''
  const userIds: string[] = []
  const asAdmin = () => ({ Authorization: `Bearer ${adminToken}`, 'X-Change-Reason': 'test change' })
  const asSales = () => ({ Authorization: `Bearer ${salesToken}`, 'X-Change-Reason': 'test change' })

  beforeAll(async () => {
    process.env.IMAGE_AI_PROVIDER = 'mock'
    for (const role of ['admin', 'owner'] as const) {
      const user = await createUser({ email: `pano-${role}-${Date.now()}@tiletheory.test`, password: PASSWORD, name: role, role })
      userIds.push(user.id)
      const { token } = await createSession(user.id, 'vitest')
      if (role === 'admin') adminToken = token
      else salesToken = token
    }
  })
  afterAll(async () => { for (const id of userIds) await deleteUser(id).catch(() => {}) })

  it('reports its stage, logs the run with prompt version and scores, and takes a rating', async () => {
    const tile = (await request(app).get('/api/catalogue').set(asAdmin())).body.products[0].id
    const draft = await request(app).post('/api/renders/generate').set(asAdmin())
      .send({ source: 'moodboard', productIds: [tile], surfaces: { [tile]: 'Floor' }, description: 'A bathroom' })
    expect(draft.status).toBe(201)
    const kept = await request(app).post(`/api/renders/${draft.body.id}/approve`).set(asAdmin())
      .send({ showroom: { category: 'Bathroom' } })
    const roomId = kept.body.showroomRoomId as string

    const listed = (await request(app).get('/api/showroom/rooms').set(asAdmin())).body.find((x: { id: string }) => x.id === roomId)
    expect(listed).toHaveProperty('stage')

    const until = Date.now() + 40_000
    let room
    for (;;) {
      room = (await request(app).get('/api/showroom/rooms').set(asAdmin())).body.find((x: { id: string }) => x.id === roomId)
      if (room?.status !== 'generating' || Date.now() > until) break
      await new Promise((r) => setTimeout(r, 300))
    }
    expect(room.status).toBe('ready')
    expect(room.stage).toBeNull()

    /* The run: who made it, with what, how long, and how it scored. */
    expect((await request(app).get(`/api/showroom/rooms/${roomId}/runs`).set(asSales())).status).toBe(403)
    const runs = (await request(app).get(`/api/showroom/rooms/${roomId}/runs`).set(asAdmin())).body
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ status: 'completed', attempt: 1, promptVersion: PROMPT_VERSION, provider: 'mock' })
    expect(runs[0].prompt).toContain('REFERENCE IMAGE 2 IS THE APPROVED PHOTOGRAPH')
    expect(runs[0].analysis.source).toBe('local')
    expect(runs[0].validation.metrics.ratio).toBe(2)
    expect(runs[0].validation.enforced).toBe(false)
    expect(runs[0].timings.total).toBeGreaterThan(0)
    expect(runs[0].params.room.halfW).toBeLessThan(PANO_ROOM.halfW)

    /* A person's verdict is kept with that run. */
    expect((await request(app).post(`/api/showroom/rooms/${roomId}/rating`).set(asSales()).send({ rating: 2 })).status).toBe(400)
    expect((await request(app).post(`/api/showroom/rooms/${roomId}/rating`).set(asSales())
      .send({ rating: -1, feedback: 'the tiles changed colour' })).status).toBe(200)
    const rated = (await request(app).get(`/api/showroom/rooms/${roomId}/runs`).set(asAdmin())).body[0]
    expect(rated).toMatchObject({ rating: -1, feedback: 'the tiles changed colour' })

    await request(app).delete(`/api/showroom/rooms/${roomId}`).set(asAdmin())
    await request(app).delete(`/api/renders/${draft.body.id}`).set(asAdmin())
  }, 60_000)
})

describe('a 1K panorama that the enhancer will double', () => {
  it('counts the 2x enhancement toward the width rule, but still demands 2:1', async () => {
    const { validatePanorama } = await import('../src/ai/panoramaValidate.js')
    const sharpLib = (await import('sharp')).default
    const make = async (w: number, h: number) => {
      const { data, info } = await sharpLib({ create: { width: w, height: h, channels: 3, background: '#8a7f70' } })
        .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect x="0" y="${h * 0.6}" width="${w}" height="${h * 0.4}" fill="#3a332c"/><circle cx="${w * 0.3}" cy="${h * 0.4}" r="${h * 0.1}" fill="#d9cfc0"/></svg>`) }])
        .raw().toBuffer({ resolveWithObject: true })
      return { data, width: info.width, height: info.height, channels: info.channels }
    }
    const small = await make(1376, 688)
    expect((await validatePanorama({ raw: small })).failures).toContain('projection')
    expect((await validatePanorama({ raw: small, upscale: 2 })).failures).not.toContain('projection')
    const wrongShape = await make(1376, 774)
    expect((await validatePanorama({ raw: wrongShape, upscale: 2 })).failures).toContain('projection')
  })
})
