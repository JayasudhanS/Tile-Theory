import { create } from 'zustand'
import { api, getToken, setToken, setSessionLostHandler } from '../data/apiClient'

/*
  Who is signed in, if anyone.

  Signing in is OPTIONAL and enables two things: the owner's work syncs to the
  server (and so across iPads and a browser refresh that clears local storage),
  and the admin catalogue tools unlock. The app is fully usable signed out — the
  catalogue browses from the snapshot, and favourites and designs persist locally
  (spec: the owner drives; offline-first; no client logins).

  So this is not a gate in front of the app. It is a capability the owner turns
  on at the start of a showroom day.
*/

export interface AuthUser {
  id: string
  email: string
  name: string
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
  /** Always resolves true: the answer is deliberately the same either way. */
  forgotPassword: (email: string) => Promise<boolean>
  changePassword: (current: string, next: string) => Promise<boolean>
  /** 'pending': the request waits for an admin. 'signed-in': the first account on an empty system. */
  signup: (name: string, email: string, password: string) => Promise<'pending' | 'signed-in' | false>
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
    A REQUEST TO JOIN. The role is decided by the SERVER — it is not sent, and
    a role in this body would be ignored if it were. The request waits for an
    admin to approve it, so nobody is signed in here — except the very first
    account on an empty system, which becomes the admin and comes back signed in.
  */
  signup: async (name: string, email: string, password: string) => {
    set({ busy: true, error: null })
    const res = await api<{ pending?: boolean; token?: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST', noAuth: true,
      body: { name: name.trim(), email: email.trim().toLowerCase(), password },
    })
    if (res.ok && res.data.pending) {
      set({ busy: false, error: null })
      return 'pending' as const
    }
    if (res.ok && res.data.token) {
      setToken(res.data.token)
      set({ busy: false, status: 'authed', user: res.data.user, error: null })
      announce(res.data.user)
      return 'signed-in' as const
    }
    if (res.ok) {
      set({ busy: false, error: 'The server answered in a way this app does not understand. Try signing in.' })
      return false
    }
    set({ busy: false, error: res.offline ? 'Cannot reach the Tile Theory server.' : res.error })
    return false
  },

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

  /*
    Recovery. The server answers identically whether or not the account exists,
    and so does this — reporting anything more specific here would undo the
    protection the endpoint was written to provide.
  */
  forgotPassword: async (email: string) => {
    set({ busy: true, error: null })
    const res = await api('/api/auth/forgot-password', {
      method: 'POST', noAuth: true, body: { email: email.trim().toLowerCase() },
    })
    set({ busy: false, error: res.ok ? null : (res.offline ? 'Cannot reach the Tile Theory server.' : res.error) })
    return res.ok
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
