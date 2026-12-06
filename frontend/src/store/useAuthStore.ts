import { create } from 'zustand'
import { api, getToken, setToken, setSessionLostHandler } from '../data/apiClient'

/*
  Who is signed in.

  SIGNING IN IS REQUIRED. Every login is made by an Admin — an Admin or a Sales
  person — and the app shows only the sign-in page until a session is
  confirmed (App.tsx). 'guest' means "nobody yet": the sign-in page.

  Offline is not signed out: a saved session the server cannot be reached to
  confirm keeps the app open on its local catalogue (see restore()).
*/

export interface AuthUser {
  id: string
  email: string
  name: string
  /** Printed with the name on the PDFs this person shares. */
  phone?: string
  /** 'admin' = Admin · 'owner' = Sales person. */
  role: 'owner' | 'admin'
}

interface AuthState {
  user: AuthUser | null
  status: 'unknown' | 'guest' | 'authed'
  busy: boolean
  error: string | null

  restore: () => Promise<void>
  login: (email: string, password: string) => Promise<boolean>
  logout: () => Promise<void>
  isAdmin: () => boolean

  /** Re-reads the account from the server — role or status may have changed. */
  refreshMe: () => Promise<void>
  changePassword: (current: string, next: string) => Promise<boolean>
  deleteAccount: (password: string) => Promise<boolean>
  clearError: () => void
}

/* Notifies interested stores that a sign-in state changed, so they can sync. */
type Listener = (user: AuthUser | null) => void
const listeners = new Set<Listener>()
export function onAuthChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
function announce(user: AuthUser | null) {
  for (const fn of listeners) fn(user)
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  status: 'unknown',
  busy: false,
  error: null,

  /* Called once at boot. If a token survives from a previous session, confirm it
     still resolves to a live account before trusting it. */
  restore: async () => {
    if (!getToken()) {
      set({ status: 'guest', user: null })
      announce(null)
      return
    }
    const res = await api<{ user: AuthUser }>('/api/auth/me')
    if (res.ok) {
      set({ status: 'authed', user: res.data.user })
      announce(res.data.user)
    } else {
      /* An offline failure keeps the token for a later retry; a real rejection
         (401, already cleared by the client) drops to guest. */
      if (!res.offline) setToken(null)
      set({ status: res.offline ? 'authed' : 'guest', user: null })
      announce(null)
    }
  },

  login: async (email, password) => {
    set({ busy: true, error: null })
    const res = await api<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      noAuth: true,
      body: { email, password, deviceLabel: navigator.userAgent.slice(0, 80) },
    })
    if (res.ok) {
      setToken(res.data.token)
      set({ busy: false, status: 'authed', user: res.data.user, error: null })
      announce(res.data.user)
      return true
    }
    set({
      busy: false,
      error: res.offline
        ? 'Cannot reach the Tile Theory server. Check the showroom connection.'
        : res.error,
    })
    return false
  },

  logout: async () => {
    await api('/api/auth/logout', { method: 'POST' })  // best-effort
    setToken(null)
    set({ status: 'guest', user: null, error: null })
    announce(null)
  },

  isAdmin: () => get().user?.role === 'admin',

  clearError: () => set({ error: null }),

  /*
    Re-reads the account. Worth doing when an admin might have changed this
    user's role or disabled them mid-session — the token stays valid, so
    nothing else would notice.
  */
  refreshMe: async () => {
    const res = await api<{ user: AuthUser }>('/api/auth/me')
    if (res.ok) {
      set({ status: 'authed', user: res.data.user })
      announce(res.data.user)
    } else if (!res.offline) {
      setToken(null)
      set({ status: 'guest', user: null })
      announce(null)
    }
  },

  changePassword: async (currentPassword: string, newPassword: string) => {
    set({ busy: true, error: null })
    const res = await api<{ token: string }>('/api/auth/change-password', {
      method: 'POST', body: { currentPassword, newPassword }, passwordInBody: true,
    })
    if (res.ok) {
      /* The server signs every device out and issues this one a fresh token —
         without adopting it the owner would be signed out of the iPad they are
         holding, immediately after successfully changing their own password. */
      setToken(res.data.token)
      set({ busy: false, error: null })
      return true
    }
    set({ busy: false, error: res.offline ? 'Cannot reach the Tile Theory server.' : res.error })
    return false
  },

  /*
    Close this account for good — the red item at the foot of the reference's
    account menu.

    The password goes with the request because the server insists on it, and it
    insists because the menu is one tap away on an iPad that spends its day on a
    showroom counter. On success the token is dropped locally as well: the
    server has already revoked it, and leaving it in storage would have the app
    spend the next launch discovering that for itself.
  */
  deleteAccount: async (password: string) => {
    set({ busy: true, error: null })
    const res = await api('/api/auth/me', { method: 'DELETE', body: { password }, passwordInBody: true })
    if (res.ok) {
      setToken(null)
      set({ busy: false, error: null, status: 'guest', user: null })
      announce(null)
      return true
    }
    set({ busy: false, error: res.offline ? 'Cannot reach the Tile Theory server.' : res.error })
    return false
  },
}))

/* When the API client clears a lapsed token, reflect it here immediately. */
setSessionLostHandler(() => {
  useAuthStore.setState({ status: 'guest', user: null })
  announce(null)
})
