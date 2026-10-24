import { randomBytes } from 'node:crypto'
import { and, desc, eq, inArray, lt, like, or, type SQL } from 'drizzle-orm'
import type { Request } from 'express'
import { db } from './db/client.js'
import { activity, type ActivityRow } from './db/schema.js'
import { ApiError } from './http.js'

/*
  ACTIVITY — the history of who changed what, and why.

  Every write that changes showroom content or an account records a line here.
  The rule the owner set, enforced on the server so no screen can skip it:

    ADDING something new       a note is welcome, not required
    CHANGING or REMOVING       a reason is REQUIRED, and every admin sees it

  The reason travels in the X-Change-Reason header (URI-encoded, so any
  language survives), which keeps it out of every request body and lets one
  reason cover the several requests a single Save makes.
*/

export type EntityType =
  | 'tile' | 'photo' | 'collection' | 'brochure' | 'video' | 'mockup' | 'panorama'
  | 'moodboard' | 'render' | 'account' | 'file' | 'showroom'

const REASON_MIN = 3
const REASON_MAX = 600

/** The reason sent with this request, or null. */
export function reasonOf(req: Request): string | null {
  const raw = req.header('x-change-reason')
  if (!raw) return null
  let text: string
  try { text = decodeURIComponent(raw) } catch { text = raw }
  text = text.trim().replace(/\s+/g, ' ').slice(0, REASON_MAX)
  return text.length >= REASON_MIN ? text : null
}

/**
 * The reason for a change or removal — or a 400 that says what is missing.
 * `doing` finishes the sentence: "Say why you are deleting this tile".
 */
export function requireReason(req: Request, doing: string): string {
  const reason = reasonOf(req)
  if (!reason) {
    throw new ApiError(400, `Say why you are ${doing} — every admin sees the reason in Activity.`)
  }
  return reason
}

export interface Entry {
  action: string
  entityType: EntityType
  entityId?: string
  entityName?: string
  reason?: string | null
  changes?: Record<string, [unknown, unknown]>
}

/*
  Records one line. Never throws into the request: the change itself has
  already happened, and failing the response because the history could not be
  written would tell the admin it did not.
*/
export async function record(req: Request, entry: Entry): Promise<void> {
  const user = req.user
  try {
    await db.insert(activity).values({
      id: `ac-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
      at: new Date().toISOString(),
      actorId: user?.id ?? null,
      actorName: user ? `${user.name}${user.email ? ` (${user.email})` : ''}` : 'System',
      actorRole: user?.role ?? '',
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? '',
      entityName: (entry.entityName ?? '').slice(0, 200),
      reason: entry.reason ?? reasonOf(req) ?? '',
      changes: entry.changes ?? {},
    })
  } catch (err) {
    console.error('[activity] could not record', entry.action, entry.entityType, err)
  }
}

/*
  What an edit changed: every listed field whose value differs, as
  [before, after]. Lists and objects compare by content, so re-saving the same
  sizes is not reported as a change.
*/
export function diff<T extends object>(
  before: T | undefined, after: T | undefined, keys: (keyof T)[],
): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {}
  if (!before || !after) return out
  for (const k of keys) {
    const a = before[k]
    const b = after[k]
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out[String(k)] = [a ?? null, b ?? null]
  }
  return out
}

/*
  The three words the Activity filter offers. A file slot's action is named
  after the slot ("texture-replaced", "pdf-removed"), so each bucket also takes
  every action ending in its suffix.
*/
const GROUPS: Record<string, { actions: string[]; suffix: string }> = {
  added: { actions: ['created', 'kept', 'invited', 'requested', 'approved'], suffix: 'added' },
  changed: { actions: ['edited', 'shown', 'hidden', 'enabled', 'disabled', 'role-changed', 'password-reset'], suffix: 'replaced' },
  removed: { actions: ['deleted', 'declined'], suffix: 'removed' },
}

export interface ActivityQuery {
  limit?: number
  /** ISO time: only entries older than this (for "show more"). */
  before?: string
  actorId?: string
  entityType?: string
  action?: string
  /** A plain-words bucket for the filter: added, changed or removed. */
  group?: string
  /** Matches the item's name, the reason or who did it. */
  q?: string
}

export async function listActivity(query: ActivityQuery): Promise<ActivityRow[]> {
  const where: SQL[] = []
  if (query.before) where.push(lt(activity.at, query.before))
  if (query.actorId) where.push(eq(activity.actorId, query.actorId))
  if (query.entityType) where.push(eq(activity.entityType, query.entityType))
  if (query.action) where.push(eq(activity.action, query.action))
  const bucket = query.group ? GROUPS[query.group] : undefined
  if (bucket) {
    where.push(or(inArray(activity.action, bucket.actions), like(activity.action, `%-${bucket.suffix}`))!)
  }
  if (query.q) {
    const term = `%${query.q.replace(/[%_]/g, '')}%`
    where.push(or(like(activity.entityName, term), like(activity.reason, term), like(activity.actorName, term))!)
  }
  return db.select().from(activity)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(activity.at))
    .limit(Math.min(Math.max(query.limit ?? 50, 1), 200))
}
