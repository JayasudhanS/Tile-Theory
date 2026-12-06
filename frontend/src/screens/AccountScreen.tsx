import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../data/apiClient'
import { useAuthStore } from '../store/useAuthStore'
import { useToastStore } from '../store/useToastStore'
import { openAccountSheet } from '../components/AccountSheet'
import { ModuleHeader } from '../components/ModuleHeader'
import { ago, fmtDate } from './admin/AdminUsers'
import './admin/AdminScreens.css'
import './AccountScreen.css'

/*
  The owner's own account: who they are, their password, and the devices they
  are signed in on.

  Available to BOTH roles — an owner needs to change their own password and cut
  off a lost iPad without an administrator. The admin portal is where you manage
  OTHER people; this is where you manage yourself.
*/

type Session = {
  id: string
  deviceLabel: string
  createdAt: string
  lastSeenAt: string | null
  expiresAt: string
  revokedAt: string | null
}

export function AccountScreen() {
  const navigate = useNavigate()
  const { user, status, changePassword, busy, error, clearError, logout, refreshMe } = useAuthStore()
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [contactBusy, setContactBusy] = useState(false)
  useEffect(() => { setPhone(user?.phone ?? '') }, [user?.phone])
  async function saveContact(e: React.FormEvent) {
    e.preventDefault()
    setContactBusy(true)
    const res = await api('/api/auth/me', { method: 'PATCH', body: { phone: phone.trim() } })
    setContactBusy(false)
    if (!res.ok) { push(res.error); return }
    await refreshMe()
    push(phone.trim() ? 'Phone number saved — it will be on the PDFs you share' : 'Phone number removed')
  }
  const push = useToastStore((s) => s.push)

  const [sessions, setSessions] = useState<Session[] | null>(null)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [working, setWorking] = useState<string | null>(null)

  const loadSessions = useCallback(async () => {
    const res = await api<Session[]>('/api/auth/sessions')
    if (res.ok) setSessions(res.data.filter((s) => !s.revokedAt))
  }, [])

  useEffect(() => { if (status === 'authed') void loadSessions() }, [status, loadSessions])

  if (status === 'unknown') {
    return <div className="acs"><ModuleHeader title="Account" kicker="Your profile" /><p className="ascr__empty">Checking your account…</p></div>
  }

  if (!user) {
    return (
      <div className="acs">
        <ModuleHeader title="Account" kicker="Your profile" />
        <div className="acs__locked">
          <h2>You are not signed in</h2>
          <p>Sign in to back your work up, change your password and manage your devices.</p>
          <button className="ascr__primary" onClick={openAccountSheet}>Sign in</button>
        </div>
      </div>
    )
  }

  const mismatch = confirm.length > 0 && next !== confirm
  const canChange = current.length > 0 && next.length >= 10 && !mismatch && !busy

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault()
    if (!canChange) return
    const ok = await changePassword(current, next)
    if (!ok) return
    setCurrent(''); setNext(''); setConfirm(''); setShow(false)
    push('Password changed — other devices signed out')
    await loadSessions()
  }

  return (
    <div className="acs">
      <ModuleHeader title="Account" kicker="Your profile and security" />

      <div className="acs__body scroll">
        <section className="acs__card acs__id">
          <span className="acs__avatar">{user.name.slice(0, 1).toUpperCase()}</span>
          <div className="acs__idmeta">
            <h2>{user.name}</h2>
            <p>{user.email}</p>
            <span className={`upill upill--${user.role}`}>
              {user.role === 'admin' ? 'Admin' : 'User'}
            </span>
          </div>
          {user.role === 'admin' && (
            <button className="acs__portal" onClick={() => navigate('/admin')}>Admin portal</button>
          )}
        </section>

        <section className="acs__card">
          <h3 className="acs__h">Your contact on shared PDFs</h3>
          <p className="acs__say">
            Every PDF you share carries your name ({user.name}) and this phone number, so the
            client knows whom to call.
          </p>
          <form className="adrw__form acs__form" onSubmit={saveContact}>
            <label className="adrw__field">
              <span>Phone number</span>
              <input name="my-phone" autoComplete="tel" inputMode="tel" value={phone} maxLength={24}
                onChange={(e) => setPhone(e.target.value)} placeholder="e.g. +91 98765 43210" />
            </label>
            <button className="btn btn--primary" type="submit" disabled={contactBusy || phone.trim() === (user.phone ?? '')}>
              {contactBusy ? 'Saving…' : 'Save phone number'}
            </button>
          </form>
        </section>

        <section className="acs__card">
          <h3 className="acs__h">Change password</h3>
          <p className="acs__say">
            Changing your password signs out every other device — which is the
            point, if the reason for changing it is that someone else may know it.
            This iPad stays signed in.
          </p>

          <form className="adrw__form acs__form" onSubmit={submitPassword}>
            <label className="adrw__field">
              <span>Current password</span>
              <input name="current-password" type={show ? 'text' : 'password'} value={current}
                onChange={(e) => { setCurrent(e.target.value); clearError() }}
                autoComplete="current-password" required />
            </label>
            <label className="adrw__field">
              <span>New password</span>
              <div className="acs__pwwrap">
                <input name="new-password" type={show ? 'text' : 'password'} value={next}
                  onChange={(e) => setNext(e.target.value)}
                  autoComplete="new-password" required minLength={10} />
                <button type="button" className="acs__peek" onClick={() => setShow((v) => !v)}
                  aria-label={show ? 'Hide passwords' : 'Show passwords'}>
                  {show ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
            <label className="adrw__field">
              <span>Confirm new password</span>
              <input name="confirm-password" type={show ? 'text' : 'password'} value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password" required />
            </label>

            {next.length > 0 && next.length < 10 && (
              <p className="acs__hint">Use at least 10 characters — a short phrase beats a short password.</p>
            )}
            {mismatch && <div className="adrw__error" role="alert">Those two passwords do not match.</div>}
            {error && <div className="adrw__error" role="alert">{error}</div>}

            <button className="adrw__primary" type="submit" disabled={!canChange}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
          </form>
        </section>

        <section className="acs__card">
          <div className="acs__hrow">
            <h3 className="acs__h">Your devices</h3>
            {sessions && sessions.length > 1 && (
              <button className="adrw__ghost acs__small" disabled={working === 'others'} onClick={async () => {
                setWorking('others')
                const res = await api<{ revoked: number }>('/api/auth/sessions/revoke-others', { method: 'POST' })
                setWorking(null)
                if (!res.ok) { push(res.error); return }
                push(`Signed out ${res.data.revoked} other device${res.data.revoked === 1 ? '' : 's'}`)
                await loadSessions()
              }}>
                {working === 'others' ? 'Working…' : 'Sign out other devices'}
              </button>
            )}
          </div>

          {sessions === null ? (
            <div className="ascr__skeleton"><span /><span /></div>
          ) : sessions.length === 0 ? (
            <p className="ascr__empty">No active sessions.</p>
          ) : (
            <ul className="acs__sessions">
              {sessions.map((s) => (
                <li key={s.id}>
                  <div className="acs__sesmeta">
                    <strong>{s.deviceLabel || 'Unnamed device'}</strong>
                    <small>Last active {ago(s.lastSeenAt) ?? 'not yet'} · signed in {fmtDate(s.createdAt)}</small>
                  </div>
                  <button className="stab__revoke" disabled={working === s.id} onClick={async () => {
                    setWorking(s.id)
                    const res = await api(`/api/auth/sessions/${s.id}`, { method: 'DELETE' })
                    setWorking(null)
                    if (!res.ok) { push(res.error); return }
                    push('Device signed out')
                    await loadSessions()
                  }}>
                    {working === s.id ? 'Revoking…' : 'Revoke'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="acs__card">
          <h3 className="acs__h">Sign out</h3>
          <p className="acs__say">
            Signing out stops syncing. Your catalogue and designs stay
            on this iPad and the showroom keeps working.
          </p>
          <button className="adrw__ghost" onClick={async () => {
            await logout()
            push('Signed out — your work stays on this iPad')
            navigate('/')
          }}>Sign out</button>
        </section>
      </div>
    </div>
  )
}
