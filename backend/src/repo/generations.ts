import { randomBytes } from 'node:crypto'
import { gte, sql } from 'drizzle-orm'
import { db } from '../db/client.js'
import { generationLog } from '../db/schema.js'

/*
  THE GENERATION COUNTER — how many images the image model has returned.

  One row per picture: a mockup, a 360° view, a 360° redrawn after failing its
  checks, a seam redraw — every one is a real request to the provider, so
  every one counts, all in the same counter. The mock provider never counts.

  Read by the separate usage dashboard through GET /api/public/generations,
  which returns COUNTS ONLY: no names, boards, tiles, users or keys.
*/

export async function recordGeneration(g: { provider: string; model: string }, at = new Date()) {
  await db.insert(generationLog).values({
    id: `g-${randomBytes(6).toString('hex')}`,
    createdAt: at.toISOString(),
    provider: g.provider,
    model: g.model,
  })
}

/*
  Days, weeks and months are the SHOWROOM's, not the server's: a server in a
  UTC data centre would otherwise start "today" at 5:30 in the morning in
  India. USAGE_TIMEZONE sets it (default Asia/Kolkata). Weeks start on Monday.
*/
const tz = () => process.env.USAGE_TIMEZONE?.trim() || 'Asia/Kolkata'

function localDate(d: Date, zone: string): { y: number; m: number; d: number; key: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value)
  const y = get('year'), m = get('month'), day = get('day')
  return { y, m, d: day, key: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}` }
}

/* Days since 1970 for a local calendar date — for counting whole days back. */
const dayNumber = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)

export interface GenerationCounts {
  total: number
  today: number
  thisWeek: number
  thisMonth: number
  thisYear: number
  /** The last 30 days, oldest first, in the showroom's time zone. */
  daily: { date: string; count: number }[]
  /** The last 12 months, oldest first. */
  monthly: { month: string; count: number }[]
  timezone: string
  updatedAt: string
}

export async function generationCounts(now = new Date()): Promise<GenerationCounts> {
  const zone = tz()
  const [all] = await db.select({ n: sql<number>`count(*)` }).from(generationLog)
  /* Only the last ~13 months are needed for every figure but the total. */
  const since = new Date(now.getTime() - 400 * 86_400_000).toISOString()
  const rows = await db.select({ at: generationLog.createdAt }).from(generationLog).where(gte(generationLog.createdAt, since))

  const today = localDate(now, zone)
  const todayN = dayNumber(today.y, today.m, today.d)
  /* Monday = 0 … Sunday = 6. */
  const weekday = (new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay() + 6) % 7
  const weekStart = todayN - weekday

  const byDay = new Map<string, number>()
  const byMonth = new Map<string, number>()
  let todayCount = 0, week = 0, month = 0, year = 0
  for (const r of rows) {
    const d = localDate(new Date(r.at), zone)
    const n = dayNumber(d.y, d.m, d.d)
    if (n > todayN) continue
    byDay.set(d.key, (byDay.get(d.key) ?? 0) + 1)
    const mk = d.key.slice(0, 7)
    byMonth.set(mk, (byMonth.get(mk) ?? 0) + 1)
    if (n === todayN) todayCount++
    if (n >= weekStart) week++
    if (d.y === today.y && d.m === today.m) month++
    if (d.y === today.y) year++
  }

  const daily = Array.from({ length: 30 }, (_, i) => {
    const t = new Date(Date.UTC(today.y, today.m - 1, today.d - (29 - i)))
    const key = t.toISOString().slice(0, 10)
    return { date: key, count: byDay.get(key) ?? 0 }
  })
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const t = new Date(Date.UTC(today.y, today.m - 1 - (11 - i), 1))
    const key = t.toISOString().slice(0, 7)
    return { month: key, count: byMonth.get(key) ?? 0 }
  })

  return {
    total: all?.n ?? 0,
    today: todayCount,
    thisWeek: week,
    thisMonth: month,
    thisYear: year,
    daily,
    monthly,
    timezone: zone,
    updatedAt: now.toISOString(),
  }
}
