import { create } from 'zustand'
import type { Design, DesignItem, DesignKind, PatternKind, ItemRole } from '../data/types'
import { api } from '../data/apiClient'
import { onAuthChange } from './useAuthStore'

/*
  THE DESIGN ENGINE — one implementation behind Moodboard Create, Free Style and
  "Open in Free Style" from a saved board (spec §16, §17).

  Moodboard and Free Style are not two editors. They are the same canvas with
  different furniture around it: a moodboard is a curated arrangement, a free
  style is a laid-out composition with patterns and grout. Sharing the engine is
  what makes a panel loadable into Free Style as a starting point rather than a
  screenshot.

  History is explicit rather than automatic: a drag is ONE undo step, not sixty.
  `begin()` marks the start of a gesture, `patch()` moves things without
  recording, so Undo does what the owner expects in front of a client.
*/

const STORAGE_KEY = 'hybrid.designs.v1'
const HISTORY_LIMIT = 60

function loadSaved(): Design[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Design[]) : []
  } catch {
    return []
  }
}
function persist(designs: Design[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(designs))
  } catch {
    /* A full or blocked store must never interrupt a presentation. */
  }
}

const uid = () => `it-${Math.random().toString(36).slice(2, 9)}`

/*
  Server sync for the owner's designs.

  localStorage remains the working store — a design is never lost to a dropped
  connection — and these calls back it up server-side when signed in, so a board
  made on one iPad appears on another and survives a browser-data wipe. Every
  call is best-effort: a failure leaves the local design untouched.
*/
let designAuthed = false

/*
  FREE STYLE ONLY. Moodboards are the admins' boards, saved from TT Moodboards
  with a reason every other admin can read; a background sync re-sending them
  would be an "edit" nobody made. They also arrive with the catalogue, so this
  store never needs its own copy.
*/
function pushDesign(d: Design) {
  if (designAuthed && !d.seeded && d.kind !== 'moodboard') {
    void api(`/api/designs/${d.id}`, {
      method: 'PUT',
      body: { id: d.id, kind: d.kind, name: d.name, items: d.items },
    }).then((res) => {
      /*
        410: a tile on this board was deleted, and the board was deleted with
        it on the server. This iPad's copy goes too, or it would come back.
      */
      if (!res.ok && res.status === 410) dropLocal(d.id)
    })
  }
}

function dropLocal(id: string) {
  const state = useDesignStore.getState()
  const saved = state.saved.filter((x) => x.id !== id)
  persist(saved)
  useDesignStore.setState({ saved, editingId: state.editingId === id ? null : state.editingId })
}
function deleteDesignRemote(id: string, kind: DesignKind) {
  if (designAuthed && kind !== 'moodboard') void api(`/api/designs/${id}`, { method: 'DELETE' })
}

interface DesignState {
  kind: DesignKind
  name: string
  items: DesignItem[]
  selectedId: string | null
  grid: boolean
  /** Set when the working design came from a saved design. */
  editingId: string | null
  dirty: boolean

  past: DesignItem[][]
  future: DesignItem[][]

  saved: Design[]

  /* lifecycle */
  startNew: (kind: DesignKind) => void
  load: (design: Design) => void
  setName: (name: string) => void

  /* items */
  addMaterial: (productId: string, opts?: Partial<DesignItem>) => string
  addSwatch: (colour: string) => string
  addText: (text: string) => string
  select: (id: string | null) => void
  begin: () => void
  patch: (id: string, patch: Partial<DesignItem>) => void
  commit: (id: string, patch: Partial<DesignItem>) => void
  remove: (id: string) => void
  duplicate: (id: string) => void
  bringForward: (id: string) => void
  sendBackward: (id: string) => void

  /* canvas */
  toggleGrid: () => void
  undo: () => void
  redo: () => void
  reset: () => void

  /* persistence */
  save: () => Design
  deleteSaved: (id: string) => void
  savedOfKind: (kind: DesignKind) => Design[]
  toDesign: () => Design
}

export const useDesignStore = create<DesignState>((set, get) => ({
  kind: 'freestyle',
  name: '',
  items: [],
  selectedId: null,
  grid: true,
  editingId: null,
  dirty: false,
  past: [],
  future: [],
  saved: loadSaved(),

  startNew: (kind) =>
    set({
      kind,
      name: '',
      items: [],
      selectedId: null,
      editingId: null,
      dirty: false,
      past: [],
      future: [],
    }),

  load: (design) =>
    set({
      kind: design.kind,
      name: design.name,
      // Deep-copy so editing a saved design never mutates the stored copy
      // until the owner actually saves.
      items: design.items.map((i) => ({ ...i })),
      selectedId: null,
      editingId: design.seeded ? null : design.id,
      dirty: false,
      past: [],
      future: [],
    }),

  setName: (name) => set({ name, dirty: true }),

  addMaterial: (productId, opts) => {
    const id = uid()
    get().begin()
    set((s) => ({
      items: [
        ...s.items,
        {
          id,
          kind: 'material',
          productId,
          // Land near the middle so the piece is visible immediately, nudged by
          // how many pieces are already down.
          x: clamp01(0.28 + (s.items.length % 4) * 0.06),
          y: clamp01(0.24 + (s.items.length % 3) * 0.07),
          w: 0.34,
          h: 0.34,
          rot: 0,
          z: nextZ(s.items),
          pattern: 'straight' as PatternKind,
          grout: 1,
          ...opts,
        },
      ],
      selectedId: id,
      dirty: true,
    }))
    return id
  },

  addSwatch: (colour) => {
    const id = uid()
    get().begin()
    set((s) => ({
      items: [...s.items, {
        id, kind: 'swatch', colour,
        x: 0.08, y: 0.72, w: 0.14, h: 0.16, rot: 0, z: nextZ(s.items),
      }],
      selectedId: id,
      dirty: true,
    }))
    return id
  },

  addText: (text) => {
    const id = uid()
    get().begin()
    set((s) => ({
      items: [...s.items, {
        id, kind: 'text', text,
        x: 0.34, y: 0.80, w: 0.42, h: 0.09, rot: 0, z: nextZ(s.items),
      }],
      selectedId: id,
      dirty: true,
    }))
    return id
  },

  select: (id) => set({ selectedId: id }),

  /** Mark the start of a gesture: one history entry for the whole drag. */
  begin: () =>
    set((s) => ({
      past: [...s.past, s.items.map((i) => ({ ...i }))].slice(-HISTORY_LIMIT),
      future: [],
    })),

  /** Move during a gesture — deliberately does NOT record history. */
  patch: (id, patch) =>
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
      dirty: true,
    })),

  /** A discrete change (a control tap) — records history itself. */
  commit: (id, patch) => {
    get().begin()
    get().patch(id, patch)
  },

  remove: (id) => {
    get().begin()
    set((s) => ({
      items: s.items.filter((i) => i.id !== id),
      selectedId: s.selectedId === id ? null : s.selectedId,
      dirty: true,
    }))
  },

  duplicate: (id) => {
    const src = get().items.find((i) => i.id === id)
    if (!src) return
    const copy: DesignItem = {
      ...src,
      id: uid(),
      x: clamp01(src.x + 0.04),
      y: clamp01(src.y + 0.04),
      z: nextZ(get().items),
    }
    get().begin()
    set((s) => ({ items: [...s.items, copy], selectedId: copy.id, dirty: true }))
  },

  bringForward: (id) => {
    get().begin()
    set((s) => ({
      items: s.items.map((i) => (i.id === id ? { ...i, z: nextZ(s.items) } : i)),
      dirty: true,
    }))
  },

  sendBackward: (id) => {
    get().begin()
    set((s) => {
      const min = Math.min(...s.items.map((i) => i.z), 0)
      return { items: s.items.map((i) => (i.id === id ? { ...i, z: min - 1 } : i)), dirty: true }
    })
  },

  toggleGrid: () => set((s) => ({ grid: !s.grid })),

  undo: () =>
    set((s) => {
      if (s.past.length === 0) return s
      const previous = s.past[s.past.length - 1]
      return {
        items: previous,
        past: s.past.slice(0, -1),
        future: [s.items.map((i) => ({ ...i })), ...s.future].slice(0, HISTORY_LIMIT),
        selectedId: null,
        dirty: true,
      }
    }),

  redo: () =>
    set((s) => {
      if (s.future.length === 0) return s
      const next = s.future[0]
      return {
        items: next,
        past: [...s.past, s.items.map((i) => ({ ...i }))].slice(-HISTORY_LIMIT),
        future: s.future.slice(1),
        selectedId: null,
        dirty: true,
      }
    }),

  reset: () => {
    get().begin()
    set({ items: [], selectedId: null, dirty: true })
  },

  toDesign: () => {
    const s = get()
    return {
      id: s.editingId ?? `d-${Date.now().toString(36)}`,
      kind: s.kind,
      name: s.name.trim() || defaultName(s.kind, s.saved.length),
      items: s.items.map((i) => ({ ...i })),
      createdAt: new Date().toISOString(),
    }
  },

  save: () => {
    const design = get().toDesign()
    set((s) => {
      const without = s.saved.filter((d) => d.id !== design.id)
      const saved = [design, ...without]
      persist(saved)
      pushDesign(design)
      return { saved, editingId: design.id, name: design.name, dirty: false }
    })
    return design
  },

  deleteSaved: (id) =>
    set((s) => {
      const gone = s.saved.find((d) => d.id === id)
      const saved = s.saved.filter((d) => d.id !== id)
      persist(saved)
      if (gone) deleteDesignRemote(id, gone.kind)
      return { saved, editingId: s.editingId === id ? null : s.editingId }
    }),

  savedOfKind: (kind) => get().saved.filter((d) => d.kind === kind),
}))

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const nextZ = (items: DesignItem[]) => (items.length ? Math.max(...items.map((i) => i.z)) + 1 : 0)

function defaultName(kind: DesignKind, n: number): string {
  return kind === 'moodboard'
    ? `Moodboard ${String(n + 1).padStart(3, '0')}`
    : `Design ${String(n + 1).padStart(3, '0')}`
}

/** Products used by a design, in placement order — drives counts and PDFs. */
export function productIdsOf(items: DesignItem[]): string[] {
  const seen: string[] = []
  for (const i of [...items].sort((a, b) => a.z - b.z)) {
    if (i.kind === 'material' && i.productId && !seen.includes(i.productId)) seen.push(i.productId)
  }
  return seen
}

export const roleLabel = (role?: ItemRole) =>
  role === 'main' ? 'Main material'
    : role === 'secondary' ? 'Supporting material'
      : role === 'decorative' ? 'Decorative piece'
        : 'Material'

/*
  On sign-in, reconcile local designs with the server.

  No design is ever dropped: local designs are kept and pushed (the server
  catches up, including anything made offline), and server-only designs are added
  locally. On a same-id conflict the local copy wins — it is the device the owner
  is actively working on — which can overwrite a newer edit from another iPad, an
  acceptable trade for a single-operator showroom and never a loss of the board.
*/
onAuthChange(async (user) => {
  designAuthed = !!user
  if (!user) return

  const res = await api<Array<{ id: string; kind: DesignKind; name: string; items: DesignItem[]; origin: 'seed' | 'owner' }>>(
    '/api/designs',
  )
  if (!res.ok) return

  const remoteOwner = res.data.filter((d) => d.origin === 'owner' && d.kind !== 'moodboard')
  const localById = new Map(useDesignStore.getState().saved.map((d) => [d.id, d]))

  /* Moodboards pulled in by an earlier version of this sync are dropped here:
     the catalogue carries them, and TT Moodboards is where they are changed. */
  const merged: Design[] = useDesignStore.getState().saved.filter((d) => d.kind !== 'moodboard')
  for (const r of remoteOwner) {
    if (!localById.has(r.id)) {
      merged.push({ id: r.id, kind: r.kind, name: r.name, items: r.items, createdAt: null })
    }
  }

  persist(merged)
  useDesignStore.setState({ saved: merged })

  /* Push every local design so the server ends up holding all of them. */
  for (const d of useDesignStore.getState().saved) pushDesign(d)
})
