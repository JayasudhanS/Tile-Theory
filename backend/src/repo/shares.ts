import { randomInt } from 'node:crypto'
import { eq, sql, desc } from 'drizzle-orm'
import { db } from '../db/client.js'
import { shares } from '../db/schema.js'

/*
  Share bundles (diagram §12 steps 1–4).

  A bundle is what the owner chose to include, frozen at the moment they
  generated the QR. It stores REFERENCES — product ids, not copies of product
  data — so the client's page and PDF always resolve against the live catalogue
  and can never show stale specifications (spec §14 rule 1).

  Designs are the one exception: a moodboard is the owner's own composition
  rather than a catalogue entity, so it travels inline with the bundle.
*/

export interface ShareBundle {
  id: string
  title: string
  subtitle: string
  sections: unknown[]
  clientName: string
  projectName: string
  clientPhone: string
  clientAddress: string
  format: '' | 'details' | 'estimate'
  salesName: string
  salesPhone: string
  createdAt: string
  expiresAt?: string | null
  revokedAt?: string | null
}

/*
  12 LETTERS = 56 random bits. A share page carries a client's name and project,
  so the id must not be guessable by trying.

  Letters only, on purpose. The link is pasted into WhatsApp and the like, whose
  link detection reads a run of digits followed by an "e" as a number in
  scientific notation ("888403666e56") and stops the link there — so tapping it
  opened a truncated address and a 404. With no digits at all that cannot
  happen. Links already issued (hex ids) keep working; ids are never parsed.
*/
function newId() {
  let id = ''
  for (let i = 0; i < 12; i++) id += String.fromCharCode(97 + randomInt(26))
  return id
}

export async function createBundle(input: {
  title?: string; subtitle?: string; sections: unknown[]
  clientName?: string; projectName?: string; clientPhone?: string; clientAddress?: string; expiresAt?: string | null
  format?: 'details' | 'estimate'; salesName?: string; salesPhone?: string
}): Promise<ShareBundle> {
  const row = {
    id: newId(),
    title: input.title?.trim() || 'Tile Theory selection',
    subtitle: input.subtitle ?? '',
    sections: input.sections,
    clientName: input.clientName ?? '',
    projectName: input.projectName ?? '',
    clientPhone: input.clientPhone ?? '',
    clientAddress: input.clientAddress ?? '',
    format: input.format ?? ('' as const),
    salesName: input.salesName ?? '',
    salesPhone: input.salesPhone ?? '',
    expiresAt: input.expiresAt ?? null,
    revokedAt: null,
    openCount: 0,
    lastOpenedAt: null,
    createdAt: new Date().toISOString(),
  }
  await db.insert(shares).values(row)
  return row
}

/** Returns undefined for links that are missing, revoked or past expiry. */
export async function getBundle(id: string): Promise<ShareBundle | undefined> {
  const [row] = await db.select().from(shares).where(eq(shares.id, id)).limit(1)
  if (!row) return undefined
  if (row.revokedAt) return undefined
  if (row.expiresAt && new Date(row.expiresAt).getTime() < Date.now()) return undefined
  return row
}

/*
  Records that the client actually opened the link. Deliberately fire-and-forget:
  a failed counter must never stop the page rendering on their phone.
*/
export function recordOpen(id: string): void {
  void db.update(shares)
    .set({
      openCount: sql`${shares.openCount} + 1`,
      lastOpenedAt: new Date().toISOString(),
    })
    .where(eq(shares.id, id))
    .catch((err) => console.error('[share] open counter failed:', err))
}

export async function listBundles(limit = 50) {
  return db.select().from(shares).orderBy(desc(shares.createdAt)).limit(limit)
}

export async function revokeBundle(id: string): Promise<boolean> {
  const result = await db.update(shares)
    .set({ revokedAt: new Date().toISOString() })
    .where(eq(shares.id, id))
  return (result.rowsAffected ?? 0) > 0
}
