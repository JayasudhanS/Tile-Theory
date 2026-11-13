import { describe, it, expect, beforeAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { db } from '../src/db/client.js'
import { generationLog } from '../src/db/schema.js'
import { recordGeneration, generationCounts } from '../src/repo/generations.js'
import { generateImage } from '../src/ai/imageGen.js'

/*
  The generation counter behind the separate usage dashboard: one counter for
  every image the model returns, mockup or 360°, in the showroom's own days,
  weeks and months — and an endpoint that gives out counts and nothing else.
*/

beforeAll(async () => {
  process.env.USAGE_TIMEZONE = 'Asia/Kolkata'
  await db.delete(generationLog)
})

describe('counting generations', () => {
  it('counts today, this week, this month and this year in the showroom’s time zone', async () => {
    /* Wednesday 12 Nov 2026, 10:00 in Kolkata (04:30 UTC). */
    const now = new Date('2026-11-12T04:30:00Z')
    const at = (iso: string) => recordGeneration({ provider: 'openai', model: 'gpt-image-2.5-sunburst' }, new Date(iso))
    await at('2026-11-12T03:00:00Z') // today
    await at('2026-11-11T19:00:00Z') // 00:30 on 12 Nov in Kolkata, though 11 Nov in UTC — today
    await at('2026-11-10T06:00:00Z') // Tuesday — this week
    await at('2026-11-09T00:00:00Z') // Monday 05:30 — this week
    await at('2026-11-08T12:00:00Z') // Sunday — last week, this month
    await at('2026-10-15T12:00:00Z') // last month, this year
    await at('2025-12-31T12:00:00Z') // last year

    const c = await generationCounts(now)
    expect(c).toMatchObject({ total: 7, today: 2, thisWeek: 4, thisMonth: 5, thisYear: 6, timezone: 'Asia/Kolkata' })
    expect(c.daily).toHaveLength(30)
    expect(c.daily.at(-1)).toEqual({ date: '2026-11-12', count: 2 })
    expect(c.monthly.at(-1)).toEqual({ month: '2026-11', count: 5 })
    expect(c.monthly.at(-2)).toEqual({ month: '2026-10', count: 1 })
  })

  it('never counts the mock provider', async () => {
    const before = (await generationCounts()).total
    process.env.IMAGE_AI_PROVIDER = 'mock'
    await generateImage({ prompt: 'a room', images: [], aspect: '3:2' })
    expect((await generationCounts()).total).toBe(before)
  })
})

describe('the public counts endpoint', () => {
  it('gives the numbers, and nothing but the numbers', async () => {
    const res = await request(app).get('/api/public/generations').set('Origin', 'https://usage.example.com')
    expect(res.status).toBe(200)
    expect(Object.keys(res.body).sort()).toEqual(['daily', 'monthly', 'thisMonth', 'thisWeek', 'thisYear', 'timezone', 'today', 'total', 'updatedAt'])
    expect(res.body.total).toBeGreaterThanOrEqual(7)
    expect(res.headers['access-control-allow-origin']).toBe('*')
    expect(JSON.stringify(res.body)).not.toMatch(/gpt-image|openai|sunburst/)
  })

  it('can be switched off', async () => {
    process.env.PUBLIC_USAGE = 'off'
    expect((await request(app).get('/api/public/generations')).status).toBe(404)
    delete process.env.PUBLIC_USAGE
  })
})
