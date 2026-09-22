import { create } from 'zustand'

/*
  Quiet confirmations. The owner is talking to a client, not watching the screen
  for feedback — so an action like "added to share" must confirm itself visibly
  but briefly, without a dialog to dismiss.
*/

export interface Toast {
  id: number
  message: string
  action?: { label: string; run: () => void }
}

interface ToastState {
  toasts: Toast[]
  push: (message: string, action?: Toast['action']) => void
  dismiss: (id: number) => void
}

let nextId = 1

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (message, action) => {
    const id = nextId++
    set((s) => ({ toasts: [...s.toasts, { id, message, action }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 2800)
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}))
