import { randomBytes } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { db } from '../db/client.js'
import { panoramaRuns } from '../db/schema.js'

/*
  THE 360° RUN LOG — one row per attempt (see the table's note in
  db/schema.ts). Written by the job as it goes, read by the evaluation
  script and by Admins judging a room; rated by people from the showroom.
*/

export type PanoramaRunRow = typeof panoramaRuns.$inferSelect

const now = () => new Date().toISOString()

export async function startRun(input: {
  roomId: string
  attempt: number
  promptVersion: string
  provider?: string | null
  model?: string | null
}): Promise<PanoramaRunRow> {
  const row: PanoramaRunRow = {
    id: `pr-${randomBytes(6).toString('hex')}`,
    roomId: input.roomId,
    attempt: input.attempt,
    status: 'running',
    failureCategory: null,
    error: null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    promptVersion: input.promptVersion,
    prompt: null,
    params: {},
    analysis: null,
    validation: null,
    timings: {},
    usage: null,
    costUsd: null,
    panoKey: null,
    rating: null,
    feedback: null,
    ratedBy: null,
    createdAt: now(),
    finishedAt: null,
  }
  await db.insert(panoramaRuns).values(row)
  return row
}

export async function updateRun(id: string, patch: Partial<PanoramaRunRow>) {
  const done = patch.status && patch.status !== 'running'
  await db.update(panoramaRuns).set({ ...patch, ...(done ? { finishedAt: now() } : {}) }).where(eq(panoramaRuns.id, id))
}

export async function runsFor(roomId: string): Promise<PanoramaRunRow[]> {
  return db.select().from(panoramaRuns).where(eq(panoramaRuns.roomId, roomId)).orderBy(desc(panoramaRuns.createdAt))
}

export async function allRuns(limit = 500): Promise<PanoramaRunRow[]> {
  return db.select().from(panoramaRuns).orderBy(desc(panoramaRuns.createdAt)).limit(limit)
}

/** A person's verdict on the run that made a room's current 360°. */
export async function rateLatest(roomId: string, rating: 1 | -1, feedback: string, userId: string): Promise<PanoramaRunRow | null> {
  const [latest] = (await runsFor(roomId)).filter((r) => r.status === 'completed')
  if (!latest) return null
  await db.update(panoramaRuns).set({ rating, feedback: feedback.slice(0, 1000), ratedBy: userId }).where(eq(panoramaRuns.id, latest.id))
  return { ...latest, rating, feedback, ratedBy: userId }
}

/* ------------------------------------------------------------ cost */

/*
  WHAT AN ATTEMPT COST, from the provider's own token counts — an ESTIMATE,
  because the rates are set here rather than read from a bill. Defaults are
  the OpenAI GPT Image rates in API-SERVICES-AND-COSTS.md; set
  IMAGE_AI_PRICE_TEXT_IN / IMAGE_AI_PRICE_IMAGE_IN / IMAGE_AI_PRICE_IMAGE_OUT
  (USD per million tokens) when the model's rates differ. The vision call is
  priced only when VISION_AI_PRICE_IN and VISION_AI_PRICE_OUT are set.
*/
const rate = (name: string, fallback: number | null) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v >= 0 && process.env[name]?.trim() ? v : fallback
}

export function imageCostUsd(u: { inputTextTokens?: number; inputImageTokens?: number; inputTokens?: number; outputTokens?: number } | undefined): number | null {
  if (!u || (u.outputTokens === undefined && u.inputTokens === undefined)) return null
  const text = u.inputTextTokens ?? 0
  const image = u.inputImageTokens ?? Math.max(0, (u.inputTokens ?? 0) - text)
  return (text * rate('IMAGE_AI_PRICE_TEXT_IN', 5)! + image * rate('IMAGE_AI_PRICE_IMAGE_IN', 8)! + (u.outputTokens ?? 0) * rate('IMAGE_AI_PRICE_IMAGE_OUT', 30)!) / 1e6
}

export function visionCostUsd(u: { inputTokens?: number; outputTokens?: number } | undefined): number | null {
  const pin = rate('VISION_AI_PRICE_IN', null)
  const pout = rate('VISION_AI_PRICE_OUT', null)
  if (!u || pin === null || pout === null) return null
  return ((u.inputTokens ?? 0) * pin + (u.outputTokens ?? 0) * pout) / 1e6
}
