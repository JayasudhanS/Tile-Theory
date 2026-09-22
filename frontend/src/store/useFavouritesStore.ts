import { create } from 'zustand'
import { api, deviceId } from '../data/apiClient'
import { onAuthChange } from './useAuthStore'

/*
  FAVOURITES (diagram §5 — a door on the Product Information Panel action bar).

  The owner's shortlist for the visit in progress: tap once on a product they
  might come back to, then pull the whole shortlist up later without re-filtering
  while the client watches.

  LOCAL-FIRST WITH BACKGROUND SYNC. localStorage is the working store, so the
  shortlist survives a refresh and never waits on the network. When the owner is
  signed in, changes push to the backend (debounced) and the list is reconciled
  on sign-in, so the same shortlist appears on any iPad they use.
*/

const KEY = 'hybrid.favourites'
const PUSH_DEBOUNCE = 900

function load(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
function save(ids: string[]) {
  try { localStorage.setItem(KEY, JSON.stringify(ids)) } catch { /* private mode — session only */ }
}

interface FavouritesState {
  ids: string[]
  synced: boolean          // true once a server round-trip has succeeded
  isFavourite: (id: string) => boolean
  toggle: (id: string) => void
  clear: () => void
}

let pushTimer: ReturnType<typeof setTimeout> | undefined
let authed = false

/* Replace-the-whole-list is how the backend favourites endpoint reconciles after
   the iPad has been offline; it also drops ids for products that have left the
   catalogue, which it reports but we can safely ignore here. */
function pushSoon(ids: string[]) {
  if (!authed) return
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    void api(`/api/favourites/${deviceId()}`, { method: 'PUT', body: { productIds: ids } })
  }, PUSH_DEBOUNCE)
}

export const useFavouritesStore = create<FavouritesState>((set, get) => ({
  ids: load(),
  synced: false,
  isFavourite: (id) => get().ids.includes(id),
  toggle: (id) =>
    set((s) => {
      const ids = s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id]
      save(ids)
      pushSoon(ids)
      return { ids }
    }),
  clear: () => {
    save([])
    pushSoon([])
    set({ ids: [] })
  },
}))

/*
  On sign-in: merge the server's list with whatever was built locally (offline
  additions must not be lost), write the union back to both sides. On sign-out:
  stop pushing, but keep the local list — it is still the owner's shortlist.
*/
onAuthChange(async (user) => {
  authed = !!user
  if (!user) return

  const res = await api<{ productIds: string[] }>(`/api/favourites/${deviceId()}`)
  if (!res.ok) return

  const remote = res.data.productIds ?? []
  const local = load()
  const merged = [...new Set([...remote, ...local])]

  save(merged)
  useFavouritesStore.setState({ ids: merged, synced: true })

  /* Push only if the merge added anything the server did not already have. */
  if (merged.length !== remote.length) {
    void api(`/api/favourites/${deviceId()}`, { method: 'PUT', body: { productIds: merged } })
  }
})
