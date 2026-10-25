import { useMemo } from 'react'
import { repository, getCatalogueVersion } from './repository'
import { SHOWROOM_ROOMS, categoryKey } from './showroom'
import { useStudioRooms, studioSpaceId, type StudioRoom, type RoomBoard } from './studioRooms'
import { moodboardCode } from './ttMoodboards'
import { assetUrl } from '../components/TileImage'

/*
  EVERY ROOM IN THE SHOWROOM, as one searchable list.

  The four rooms the showroom was built with, and every room added from the
  studio — read from the server, never a list kept here. Search matches only
  what the records really hold: a room's name, category and brief, the name
  and number of the board it was made from, and the names and codes of its
  tiles. Category and search work together: both must match.
*/

export interface RoomRecord {
  /** The address the room is walked at. */
  spaceId: string
  name: string
  category: string
  /** One line about it: a built-in room's description, a studio room's brief. */
  line: string
  image: string
  status: 'ready' | 'generating' | 'failed'
  error: string | null
  builtIn: boolean
  /** Studio rooms only. */
  studio: StudioRoom | null
  board: RoomBoard | null
  boardId: string | null
  /** Everything search looks in, lower-case. */
  haystack: string
}

/* The built-in rooms, filed under the same words the studio's rooms use. */
const BUILT_IN_CATEGORY: Record<string, string> = {
  living: 'Living room', kitchen: 'Kitchen', bedroom: 'Bedroom', bathroom: 'Bathroom',
}

/** A category as shown: the first spelling it was seen in, capitalised. */
const display = (c: string) => c.trim().charAt(0).toUpperCase() + c.trim().slice(1)

function tileWords(ids: string[]): string {
  return ids.map((id) => {
    const p = repository.getProduct(id)
    return p ? `${p.name} ${p.code}` : ''
  }).join(' ')
}

export function useShowroomRooms() {
  const studio = useStudioRooms((s) => s.rooms)
  const loaded = useStudioRooms((s) => s.loaded)
  const error = useStudioRooms((s) => s.error)
  const version = getCatalogueVersion()

  const records = useMemo<RoomRecord[]>(() => {
    const built: RoomRecord[] = SHOWROOM_ROOMS.map((r) => {
      const category = BUILT_IN_CATEGORY[r.id] ?? r.name
      return {
        spaceId: r.id, name: r.name, category, line: r.line, image: r.card,
        status: 'ready', error: null, builtIn: true, studio: null, board: null, boardId: null,
        haystack: [r.name, category, r.line, r.id].join(' ').toLowerCase(),
      }
    })
    const made: RoomRecord[] = studio.map((r) => ({
      spaceId: studioSpaceId(r.id),
      name: r.name,
      category: display(r.category),
      line: r.description,
      image: assetUrl(r.imageKey, 'card'),
      status: r.status === 'ready' && !r.panoKey ? 'generating' : r.status,
      error: r.error,
      builtIn: false,
      studio: r,
      board: r.board,
      boardId: r.boardId,
      haystack: [
        r.name, r.category, r.description, r.id,
        r.board?.name ?? '', r.board ? moodboardCode(r.board.number) : '',
        r.board?.kind === 'freestyle' ? 'free style' : r.board ? 'moodboard' : '',
        tileWords([...new Set([...r.productIds, ...(r.board?.productIds ?? [])])]),
      ].join(' ').toLowerCase(),
    }))
    return [...made, ...built]
  }, [studio, version])

  return { records, loaded, error }
}

/** The categories present, in a stable order, each with how many rooms. */
export function categoriesOf(records: RoomRecord[]): { key: string; label: string; n: number }[] {
  const seen = new Map<string, { label: string; n: number }>()
  for (const r of records) {
    const k = categoryKey(r.category)
    const e = seen.get(k)
    if (e) e.n++
    else seen.set(k, { label: r.category, n: 1 })
  }
  return [...seen.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => a.label.localeCompare(b.label))
}

/** Every word of the query must appear somewhere in the room's own record. */
export function matches(record: RoomRecord, query: string, category: string | null): boolean {
  if (category && categoryKey(record.category) !== category) return false
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return words.every((w) => record.haystack.includes(w))
}
