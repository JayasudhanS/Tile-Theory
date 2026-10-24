import { create } from 'zustand'
import { api } from './apiClient'
import { assetUrl, corsSafeAssetUrl } from '../components/TileImage'
import { registerStudioRoom, forgetStudioRoom, STUDIO_PREFIX } from './showroom'

/*
  ROOMS FROM THE STUDIO, in TT Virtual Showroom.

  When someone approves a mockup made from a Moodboard or Free Style and says
  yes to the showroom, the server keeps the picture and makes a 360° panorama
  of the same room in the background (backend showroom/studioRooms.ts). This
  store lists them, registers each ready one with the viewer, and checks back
  every few seconds while any is still being made.
*/

export interface StudioRoom {
  id: string
  name: string
  category: string
  description: string
  imageKey: string
  panoKey: string | null
  status: 'generating' | 'ready' | 'failed'
  error: string | null
  productIds: string[]
  placements: { surface: string; productId: string; size?: string }[]
  enhanced: boolean
  source: string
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
  load: () => Promise<void>
  retry: (id: string) => Promise<string | null>
  remove: (id: string, reason: string) => Promise<string | null>
}

let timer: number | null = null

export const useStudioRooms = create<StudioState>((set, get) => ({
  rooms: [],
  loaded: false,

  load: async () => {
    const res = await api<StudioRoom[]>('/api/showroom/rooms')
    if (!res.ok) { set({ loaded: true }); return }
    register(res.data, get().rooms)
    set({ rooms: res.data, loaded: true })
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

  remove: async (id, reason) => {
    const res = await api(`/api/showroom/rooms/${id}`, { method: 'DELETE', reason })
    if (!res.ok) return res.error
    await get().load()
    return null
  },
}))
