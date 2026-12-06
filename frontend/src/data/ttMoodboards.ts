import { api, apiUpload, getToken, type ApiResult } from './apiClient'
import { refreshCatalogue, repository } from './repository'
import { arrange, toItems } from './trayLayout'
import type { Design, DesignItem, Render, RenderSource, ShareSection } from './types'

/*
  TT MOODBOARDS — the calls behind Moodboards, Free Style and Rendered
  Mockups, in one place so the screens stay about layout.

  A BOARD is an ordered list of tiles. Order matters: the first tile is the
  floor when the AI makes a mockup, the second the walls, the third a feature
  wall, the rest accents. A saved Moodboard is stored as a design (kind
  'moodboard') whose items are the tiles laid out in a grid, which is what lets
  the share PDF and older boards keep working unchanged.
*/

/** "TT-MB-007" — a moodboard's number as everyone says it; '' before it has one. */
export const moodboardCode = (n: number | null | undefined) =>
  n ? `TT-MB-${String(n).padStart(3, '0')}` : ''

/** A board's name with its number in front, for titles and shares. */
export const numberedName = (b: { name: string; number?: number | null }) =>
  [moodboardCode(b.number), b.name === moodboardCode(b.number) ? '' : b.name].filter(Boolean).join(' · ')

/** Where a board opens in TT Moodboards: its Moodboard page, or Free Style with it loaded. */
export const boardPath = (b: { id: string; kind: string }) =>
  b.kind === 'moodboard' ? `/deco/moodboards/${b.id}` : `/deco/freestyle?board=${b.id}`

/*
  WHERE A TILE GOES IS THE USER'S CHOICE, never its place on the board. The
  first tile used to be labelled "Floor", the second "Walls", the third
  "Feature wall" by order alone — and the AI laid them that way. Now each
  tile carries the surface the user picked (DesignItem.surface), and a tile
  with none says so and is asked about before a mockup is made.
*/
export const SURFACES = ['Floor', 'Walls', 'Feature wall', 'Left wall', 'Right wall', 'Accents'] as const
export type Surface = (typeof SURFACES)[number]
export const UNASSIGNED = 'Assign surface'
export const surfaceLabel = (surface?: string | null) => surface || UNASSIGNED

/** The tiles on a design, in board order, once each. */
export function boardTiles(design: Pick<Design, 'items'>): string[] {
  const ids: string[] = []
  for (const item of [...design.items].sort((a, b) => a.z - b.z)) {
    if (item.kind === 'material' && item.productId && !ids.includes(item.productId)) ids.push(item.productId)
  }
  return ids
}

/*
  A board's tiles as design items, in the standard tray arrangement — for a
  board that has no layout of its own yet. Fractions of the tray's floor, as
  the PDF expects.
*/
export function itemsFor(productIds: string[]): DesignItem[] {
  return toItems(arrange(productIds, {}, (id) => repository.getProduct(id)?.size ?? ''))
}

/** A board as a share section — a saved Moodboard, or one being made now. */
export function boardSection(name: string, productIds: string[], id?: string, items?: DesignItem[]): ShareSection {
  return { kind: 'design', design: { id: id ?? `board-${Date.now()}`, kind: 'moodboard', name, items: items ?? itemsFor(productIds), createdAt: null } }
}

/* ------------------------------------------------------------- moodboards */

/*
  Changing or deleting a saved moodboard needs a reason (Activity); making one
  does not.

  KIND MATTERS. 'moodboard' is showroom content and travels in the catalogue
  payload, so it appears in Moodboards for everyone. 'freestyle' is the board
  somebody built on their way to a mockup: it is stored so a rendered mockup
  can still name — and reopen — what it was made from, and the catalogue
  filters it out, so it never turns up in the Moodboards list.
*/
export async function saveMoodboard(input: {
  id?: string; name: string; items: DesignItem[]; reason?: string; kind?: Design['kind']
}) {
  const body = { kind: input.kind ?? 'moodboard', name: input.name, items: input.items }
  const res = input.id
    ? await api<Design>(`/api/designs/${input.id}`, { method: 'PUT', body, reason: input.reason })
    : await api<Design>('/api/designs', { method: 'POST', body })
  /* Moodboards travel in the catalogue payload, so the list catches up. A
     freestyle board is not in it, so there is nothing to refresh for. */
  if (res.ok && (input.kind ?? 'moodboard') === 'moodboard') await refreshCatalogue()
  return res
}

/* A board by id — how a rendered mockup reopens the one it was made from. */
export const getDesign = (id: string) => api<Design>('/api/designs/' + id)

export async function deleteMoodboard(id: string, reason: string) {
  const res = await api(`/api/designs/${id}`, { method: 'DELETE', reason })
  if (res.ok) await refreshCatalogue()
  return res
}

/* ------------------------------------------------------------------- AI */

export interface AiStatus {
  configured: boolean
  provider: string | null
  model: string | null
  sample: boolean
  problem: string | null
}

/* Both need a signed-in person; asking without one only fills the console with 401s. */
const signedOut = <T,>(): Promise<ApiResult<T>> =>
  Promise.resolve({ ok: false, status: 401, error: 'Sign in to use this.', offline: false })

export const aiStatus = () => (getToken() ? api<AiStatus>('/api/ai/status') : signedOut<AiStatus>())

export function generateMockup(input: {
  source: RenderSource
  productIds: string[]
  /** Per tile, the format it is laid in for this room, in mm — "800x800". */
  sizes?: Record<string, string>
  /** Per tile, where the user put it — Floor, Walls, Feature wall, Left wall, Right wall or Accents. */
  surfaces?: Record<string, string>
  description: string
  roomImageKey?: string | null
  boardId?: string | null
  name?: string
  replaces?: string | null
}) {
  /* A model can take the best part of a minute; the server gives up at 150s. */
  return api<Render>('/api/renders/generate', { method: 'POST', body: input, timeoutMs: 180_000 })
}

/*
  Every generated picture is already in Rendered Mockups. This sends it
  somewhere ELSE as well — both optional, both a Moodboard's only, both once:
  TTMockup (its own copy of the picture) and a 360° room in TT Virtual Showroom.
*/
export interface Approved {
  destination: 'rendered'
  render: Render
  mockupId?: string | null
  showroomRoomId?: string | null
}

export async function approveMockup(id: string, body: {
  name?: string
  ttmockup?: { name: string; category: string; description?: string } | null
  /** Yes to TT Virtual Showroom, under this category — or left out for no. */
  showroom?: { category: string; name?: string } | null
}) {
  const res = await api<Approved>(`/api/renders/${id}/approve`, { method: 'POST', body })
  if (res.ok && res.data.mockupId) await refreshCatalogue()
  return res
}

/* A draft goes without a word; a kept mockup needs a reason. */
export const discardMockup = (id: string, reason?: string) => api(`/api/renders/${id}`, { method: 'DELETE', reason })

export const listRendered = () => (getToken() ? api<Render[]>('/api/renders') : signedOut<Render[]>())

export const uploadRoomPhoto = (file: File) =>
  apiUpload<{ storageKey: string; width: number; height: number }>('/api/renders/room-photo', file, { timeoutMs: 300_000 })
