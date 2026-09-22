import { create } from 'zustand'

/*
  Global UI state that must survive navigation between modules.
  - presentMode: one-tap hide of all chrome for the cast display (spec §4, §20).
  - productPanel: the Product Information Panel is a DRAWER opened over the current
    module. Opening it never changes route, so closing returns the owner exactly
    where they were (spec §5, §9). `origin` records which action-bar hops are
    relevant later; for Stage 1 it just labels the source module.
*/

interface UiState {
  presentMode: boolean
  togglePresentMode: () => void
  setPresentMode: (v: boolean) => void

  panelProductId: string | null
  panelOrigin: string | null
  openProduct: (id: string, origin: string) => void
  closeProduct: () => void
}

export const useUiStore = create<UiState>((set) => ({
  presentMode: false,
  togglePresentMode: () => set((s) => ({ presentMode: !s.presentMode })),
  setPresentMode: (v) => set({ presentMode: v }),

  panelProductId: null,
  panelOrigin: null,
  openProduct: (id, origin) => set({ panelProductId: id, panelOrigin: origin }),
  closeProduct: () => set({ panelProductId: null, panelOrigin: null }),
}))
