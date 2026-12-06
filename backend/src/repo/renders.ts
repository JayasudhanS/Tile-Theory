import { randomBytes } from 'node:crypto'
import { and, desc, eq, lt } from 'drizzle-orm'
import { db } from '../db/client.js'
import { renders, type RenderRow } from '../db/schema.js'

/*
  TT Moodboards renders — drafts from the AI, and the ones kept as Rendered
  Mockups. See the note on the table in db/schema.ts.
*/

const now = () => new Date().toISOString()

export type RenderSource = RenderRow['source']

export interface ApiRender {
  id: string
  source: RenderSource
  status: RenderRow['status']
  imageKey: string
  roomImageKey: string | null
  name: string
  description: string
  productIds: string[]
  placements: { surface: string; productId: string; size?: string }[]
  boardId: string | null
  /** The TTMockup mockup and showroom room made from it, if any. */
  mockupId: string | null
  showroomRoomId: string | null
  provider: string
  createdBy: string | null
  createdAt: string
}

export const toApiRender = (r: RenderRow): ApiRender => ({
  id: r.id, source: r.source, status: r.status, imageKey: r.imageKey,
  roomImageKey: r.roomImageKey, name: r.name, description: r.description,
  productIds: r.productIds, placements: r.placements, boardId: r.boardId,
  mockupId: r.mockupId ?? null, showroomRoomId: r.showroomRoomId ?? null,
  provider: r.provider, createdBy: r.createdBy, createdAt: r.createdAt,
})

export async function createDraft(input: {
  source: RenderSource
  imageKey: string
  roomImageKey: string | null
  name: string
  description: string
  productIds: string[]
  placements: { surface: string; productId: string; size?: string }[]
  boardId: string | null
  provider: string
  createdBy: string
  /** 'saved' keeps it in Rendered Mockups at once; 'draft' is the old preview. */
  status?: RenderRow['status']
}): Promise<ApiRender> {
  const row: RenderRow = {
    id: `rn-${randomBytes(5).toString('hex')}`,
    ...input,
    status: input.status ?? 'draft',
    mockupId: null,
    showroomRoomId: null,
    createdAt: now(),
    updatedAt: now(),
  }
  await db.insert(renders).values(row)
  return toApiRender(row)
}

export async function getRender(id: string): Promise<RenderRow | undefined> {
  const [row] = await db.select().from(renders).where(eq(renders.id, id)).limit(1)
  return row
}

/** Rendered Mockups, newest first. */
export async function listSaved(): Promise<ApiRender[]> {
  const rows = await db.select().from(renders)
    .where(eq(renders.status, 'saved')).orderBy(desc(renders.createdAt))
  return rows.map(toApiRender)
}

export async function markSaved(id: string, name: string): Promise<ApiRender | undefined> {
  await db.update(renders).set({ status: 'saved', name, updatedAt: now() }).where(eq(renders.id, id))
  const row = await getRender(id)
  return row ? toApiRender(row) : undefined
}

/** Records where else the picture went (see the columns' note in db/schema.ts). */
export async function setSentTo(id: string, patch: { mockupId?: string | null; showroomRoomId?: string | null }) {
  await db.update(renders).set({ ...patch, updatedAt: now() }).where(eq(renders.id, id))
}

export async function removeRender(id: string): Promise<RenderRow | undefined> {
  const row = await getRender(id)
  if (!row) return undefined
  await db.delete(renders).where(eq(renders.id, id))
  return row
}

/** Drafts nobody approved, older than the cutoff — for the tidy-up. */
export async function staleDrafts(olderThan: string): Promise<RenderRow[]> {
  return db.select().from(renders)
    .where(and(eq(renders.status, 'draft'), lt(renders.createdAt, olderThan)))
}
