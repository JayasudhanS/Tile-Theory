import { create } from 'zustand'
import type { ShareSection, ShareResult } from '../data/types'
import { api } from '../data/apiClient'

/*
  SHARE (diagram §12): Share/QR → What to Include → Preview → Generate QR.

  The "tray" is what the owner has gathered during the visit. Any module can add
  to it, which is what makes rule §14.5 true — every session can end in a PDF,
  whatever the owner happened to be showing.

  Sections hold references only. The bundle is frozen server-side at Generate,
  but even then it stores ids, so the PDF always renders current specifications.

  Shares are posted through api(), which carries the session token. They used
  to go through a plain fetch that sent none, and the server — which requires a
  signed-in user to create a share — refused every one with 401.
*/

export type ShareStep = 'include' | 'preview' | 'qr'

interface ShareState {
  open: boolean
  step: ShareStep
  sections: ShareSection[]
  clientName: string
  projectName: string
  clientPhone: string
  clientAddress: string
  result: ShareResult | null
  generating: boolean
  error: string | null

  openShare: (seed?: ShareSection) => void
  closeShare: () => void
  setStep: (s: ShareStep) => void

  add: (s: ShareSection) => void
  remove: (s: ShareSection) => void
  has: (s: ShareSection) => boolean
  toggle: (s: ShareSection) => void
  clear: () => void

  setClientName: (v: string) => void
  setProjectName: (v: string) => void
  setClientPhone: (v: string) => void
  setClientAddress: (v: string) => void
  generate: (title: string) => Promise<void>

  /*
    ONE-TAP SHARE — straight to the QR, with exactly these sections.

    TT Moodboards shares "this board and these mockups", not whatever the tray
    happens to hold, so it bypasses the tray: the sections are kept apart in
    `direct`, and the tray is left exactly as it was.
  */
  direct: { sections: ShareSection[]; title: string; format?: 'details' | 'estimate' } | null
  shareNow: (sections: ShareSection[], title: string) => Promise<void>
  /*
    A SELECTION OF TILES from the Product Portfolio, as one of two documents:
    'details' (each tile's specifications and rate) or 'estimate' (rate per
    sq ft × the area carried on each section, and a total). Straight to the QR.
  */
  shareSelection: (sections: ShareSection[], title: string, format: 'details' | 'estimate') => Promise<void>
}

const same = (a: ShareSection, b: ShareSection) => {
  if (a.kind !== b.kind) return false
  if (a.kind === 'product' && b.kind === 'product') return a.productId === b.productId
  if (a.kind === 'collection' && b.kind === 'collection') return a.collectionId === b.collectionId
  if (a.kind === 'catalogue' && b.kind === 'catalogue') return a.catalogueId === b.catalogueId
  if (a.kind === 'room' && b.kind === 'room') return a.roomId === b.roomId
  if (a.kind === 'render' && b.kind === 'render') return a.renderId === b.renderId
  if (a.kind === 'showroom' && b.kind === 'showroom') return a.roomId === b.roomId
  return false
}

async function postShare(body: {
  title: string; subtitle: string; sections: ShareSection[]; clientName: string; projectName: string
  clientPhone?: string; clientAddress?: string
  format?: 'details' | 'estimate'
}): Promise<{ ok: true; data: ShareResult } | { ok: false; error: string }> {
  const res = await api<ShareResult>('/api/share', { method: 'POST', body, timeoutMs: 30_000 })
  if (res.ok) return res
  return {
    ok: false,
    // The owner is mid-conversation: say plainly what went wrong, don't hang.
    error: res.offline ? 'Cannot reach the Tile Theory server. Check the showroom connection.' : res.error,
  }
}

export const useShareStore = create<ShareState>((set, get) => ({
  open: false,
  step: 'include',
  sections: [],
  clientName: '',
  projectName: '',
  clientPhone: '',
  clientAddress: '',
  result: null,
  generating: false,
  error: null,
  direct: null,

  openShare: (seed) => {
    if (seed && !get().sections.some((s) => same(s, seed))) {
      set((st) => ({ sections: [...st.sections, seed] }))
    }
    set({ open: true, step: 'include', result: null, error: null, direct: null })
  },
  closeShare: () => set({ open: false, direct: null }),
  setStep: (step) => set({ step }),

  add: (s) => set((st) => (st.sections.some((x) => same(x, s)) ? st : { sections: [...st.sections, s] })),
  remove: (s) => set((st) => ({ sections: st.sections.filter((x) => !same(x, s)) })),
  has: (s) => get().sections.some((x) => same(x, s)),
  toggle: (s) => (get().has(s) ? get().remove(s) : get().add(s)),
  clear: () => set({ sections: [], result: null }),

  setClientName: (clientName) => set({ clientName }),
  setProjectName: (projectName) => set({ projectName }),
  setClientPhone: (clientPhone) => set({ clientPhone }),
  setClientAddress: (clientAddress) => set({ clientAddress }),

  generate: async (title) => {
    const { sections, clientName, projectName, clientPhone, clientAddress } = get()
    if (sections.length === 0) {
      set({ error: 'Nothing selected to share.' })
      return
    }
    set({ generating: true, error: null })
    const res = await postShare({ title, subtitle: 'Selected during your visit', sections, clientName, projectName, clientPhone, clientAddress })
    if (res.ok) set({ result: res.data, step: 'qr', generating: false })
    else set({ generating: false, error: res.error })
  },

  shareNow: async (sections, title) => {
    set({ open: true, step: 'qr', result: null, error: null, generating: true, direct: { sections, title } })
    const { clientName, projectName, clientPhone, clientAddress } = get()
    const res = await postShare({ title, subtitle: 'Made in TT Moodboards', sections, clientName, projectName, clientPhone, clientAddress })
    if (res.ok) set({ result: res.data, generating: false })
    else set({ generating: false, error: res.error })
  },

  shareSelection: async (sections, title, format) => {
    set({ open: true, step: 'qr', result: null, error: null, generating: true, direct: { sections, title, format } })
    const { clientName, projectName, clientPhone, clientAddress } = get()
    const res = await postShare({
      title, sections, clientName, projectName, clientPhone, clientAddress, format,
      /* No tag line: the document says what it is. */
      subtitle: '',
    })
    if (res.ok) set({ result: res.data, generating: false })
    else set({ generating: false, error: res.error })
  },
}))
