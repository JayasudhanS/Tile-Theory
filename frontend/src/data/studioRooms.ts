import { create } from 'zustand'
import { api } from './apiClient'
import { assetUrl, corsSafeAssetUrl } from '../components/TileImage'
import { registerStudioRoom, forgetStudioRoom, STUDIO_PREFIX } from './showroom'

/*
  ROOMS FROM THE STUDIO, in TT Virtual Showroom.

  When someone approves a mockup made from a Moodboard or Free Style and says
  yes to the showroom, the server keeps the picture and makes a 360° panorama
  of the same room in the background (backend showroom/studioRooms.ts). The
  database is the one list of them: this store reads it, registers each ready
  room with the viewer (which is what puts it in its category's room queue),
  and checks back every few seconds while any is still being made.
  Nothing here is a second catalogue — a new room appears the next time the
  list is read.
*/

export interface RoomBoard {
  id: string
  kind: 'moodboard' | 'freestyle'
  name: string
  number: number | null
  productIds: string[]
}

export interface StudioRoom {
  id: string
  name: string
  category: string
  description: string
  imageKey: string
  panoKey: string | null
  status: 'generating' | 'ready' | 'failed'
  /** While generating: pending, analysing, reconstructing, validating or retrying. */
  stage?: 'pending' | 'analysing' | 'reconstructing' | 'validating' | 'retrying' | null
  error: string | null
  productIds: string[]
  placements: { surface: string; productId: string; size?: string }[]
  enhanced: boolean
  source: string
  /** The board it was made from, by id — null when none was recorded. */
  boardId: string | null
  /** That board, resolved by the server; null if missing or since deleted. */
  board: RoomBoard | null
  createdBy: string | null
  createdAt: string
}

/** The showroom's id for a studio room — the address it is walked at. */
export const studioSpaceId = (id: string) => `${STUDIO_PREFIX}${id}`

function register(rooms: StudioRoom[], before: StudioRoom[]) {
  for (const r of before) forgetStudioRoom(studioSpaceId(r.id))
  for (const r of rooms) {
    if (r.status !== 'ready' || !r.panoKey) continue
    const id = studioSpaceId(r.id)
    registerStudioRoom(
      { id, name: r.name, line: r.category, card: assetUrl(r.imageKey, 'card'), entry: id },
      {
        id, room: id, name: r.category,
        src: corsSafeAssetUrl(r.panoKey, 'full'),
        hd: corsSafeAssetUrl(r.panoKey, 'hd'),
        facing: 0.5, hotspots: [],
      },
    )
  }
}

interface StudioState {
  rooms: StudioRoom[]
  loaded: boolean
  /** Why the list could not be read, if it could not. */
  error: string | null
  load: () => Promise<void>
  retry: (id: string) => Promise<string | null>
  /** Good (1) or needs work (-1), with what was wrong — kept with the run that made the 360°. */
  rate: (id: string, rating: 1 | -1, feedback: string) => Promise<string | null>
  remove: (id: string, reason: string) => Promise<string | null>
}

let timer: number | null = null

export const useStudioRooms = create<StudioState>((set, get) => ({
  rooms: [],
  loaded: false,
  error: null,

  load: async () => {
    const res = await api<StudioRoom[]>('/api/showroom/rooms')
    if (!res.ok) {
      set({ loaded: true, error: res.offline ? 'Cannot reach the Tile Theory server.' : res.error })
      return
    }
    register(res.data, get().rooms)
    set({ rooms: res.data, loaded: true, error: null })
    /* While a 360° is being made, look again shortly. */
    if (timer) window.clearTimeout(timer)
    timer = res.data.some((r) => r.status === 'generating')
      ? window.setTimeout(() => { timer = null; void get().load() }, 8000)
      : null
  },

  retry: async (id) => {
    const res = await api(`/api/showroom/rooms/${id}/retry`, { method: 'POST' })
    if (!res.ok) return res.error
    await get().load()
    return null
  },

  rate: async (id, rating, feedback) => {
    const res = await api(`/api/showroom/rooms/${id}/rating`, { method: 'POST', body: { rating, feedback } })
    return res.ok ? null : res.error
  },

  remove: async (id, reason) => {
    const res = await api(`/api/showroom/rooms/${id}`, { method: 'DELETE', reason })
    if (!res.ok) return res.error
    await get().load()
    return null
  },
}))
