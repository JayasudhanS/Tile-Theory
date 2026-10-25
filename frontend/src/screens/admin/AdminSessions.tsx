import { useEffect, useState, useCallback } from 'react'
import { api } from '../../data/apiClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useToastStore } from '../../store/useToastStore'
import { ago, fmtDate } from './AdminUsers'
import { LoadFailed } from './AdminPage'
import './AdminScreens.css'

/*
  Every device currently signed in.

  The operational reason this exists: a tablet left in a showroom, or lent to
  someone who has since moved on, is a live key to the catalogue. Server-side
  sessions mean it can be cut off now rather than at token expiry — this screen
  is where that happens.

  A token value never reaches this page. The API does not return one, and there
  is no code path that could.
*/

type Session = {
  id: string
  userId: string
  userName: string
  userEmail: string
  userRole: 'owner' | 'admin'
  deviceLabel: string
  createdAt: string
  lastSeenAt: string | null
  expiresAt: string
}

export function AdminSessions() {
  const me = useAuthStore((s) => s.user)
  const push = useToastStore((s) => s.push)
  const [rows, setRows] = useState<Session[] | null>(null)
  /* Why the list could not be read — shown as that, never as "no sessions". */
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await api<Session[]>('/api/auth/all-sessions')
    if (res.ok) { setRows(res.data); setLoadError(null) }
    else setLoadError(res.error)
  }, [])

  useEffect(() => { void load() }, [load])

  async function revoke(s: Session) {
    setBusy(s.id)
    const res = await api(`/api/auth/all-sessions/${s.id}`, { method: 'DELETE' })
    setBusy(null)
    if (!res.ok) { push(res.error); return }
    push(`Signed out ${s.userName}`)
    await load()
  }

  return (
    <div className="ascr">
      <header className="ascr__head">
        <div>
          <span className="ascr__kicker">Admin</span>
          <h1 className="ascr__title">Sessions</h1>
          <p className="ascr__lede">
            Every device signed in right now. Revoking takes effect immediately,
            not when the session would have expired.
          </p>
        </div>
      </header>

      {rows !== null && loadError && (
        <p className="ascr__warn">Could not refresh the list — {loadError} What you see may be out of date.</p>
      )}
      {rows === null && loadError ? (
        <LoadFailed what="the sessions" error={loadError} onRetry={() => void load()} />
      ) : rows === null ? (
        <div className="ascr__skeleton">{[0, 1, 2].map((i) => <span key={i} />)}</div>
      ) : rows.length === 0 ? (
        <p className="ascr__empty">No active sessions.</p>
      ) : (
        <div className="stab" role="table" aria-label="Active sessions">
          <div className="stab__head" role="row">
            <span role="columnheader">Person</span>
            <span role="columnheader">Device</span>
            <span role="columnheader">Last active</span>
            <span role="columnheader">Signed in</span>
            <span role="columnheader" className="utab__sr">Action</span>
          </div>
          {rows.map((s) => {
            /* Not literally "this session" — the API never returns a token to
               compare — but the account is the same, so the wording is honest
               about what it can actually know. */
            const isMine = s.userId === me?.id
            return (
              <div key={s.id} className="stab__row" role="row">
                <span className="utab__who" role="cell">
                  <span className="utab__avatar">{s.userName.slice(0, 1).toUpperCase()}</span>
                  <span className="utab__names">
                    <strong>{s.userName} {isMine && <em>· your account</em>}</strong>
                    <small>{s.userEmail}</small>
                  </span>
                </span>
                <span className="stab__device" role="cell">{s.deviceLabel || 'Unnamed device'}</span>
                <span className="utab__when" role="cell">{ago(s.lastSeenAt) ?? 'Not used yet'}</span>
                <span className="utab__when" role="cell">{fmtDate(s.createdAt)}</span>
                <span role="cell">
                  <button className="stab__revoke" onClick={() => revoke(s)} disabled={busy === s.id}>
                    {busy === s.id ? 'Revoking…' : 'Revoke'}
                  </button>
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
