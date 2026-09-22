import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../data/apiClient'
import { openAccountSheet } from '../components/AccountSheet'
import './ResetPassword.css'

/*
  Where a reset or invitation link lands.

  PUBLIC by necessity — the whole point is that the person arriving here cannot
  sign in. The token in the URL is the only credential, which is why it is
  single-use, short-lived and verified by the server before this page will show
  a form at all.

  One component serves both cases because the mechanism is identical; only the
  wording differs. A first-time invitation says "set up your account", a
  recovery says "choose a new password", and both end in the same place.
*/

type Peek =
  | { state: 'checking' }
  | { state: 'valid'; kind: 'reset' | 'setup'; email: string; name: string }
  | { state: 'invalid'; reason: 'unknown' | 'used' | 'expired' }

export function ResetPassword() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const token = params.get('token') ?? ''

  const [peek, setPeek] = useState<Peek>({ state: 'checking' })
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  /* Ask the server what this link is for BEFORE rendering a form. Showing
     fields and only then reporting "expired" wastes the person's typing. */
  const check = useCallback(async () => {
    if (!token) { setPeek({ state: 'invalid', reason: 'unknown' }); return }
    const res = await api<
      { valid: true; kind: 'reset' | 'setup'; email: string; name: string } |
      { valid: false; reason: 'unknown' | 'used' | 'expired' }
    >(`/api/auth/reset/${encodeURIComponent(token)}`, { noAuth: true })

    if (!res.ok) { setPeek({ state: 'invalid', reason: 'unknown' }); return }
    if (!res.data.valid) { setPeek({ state: 'invalid', reason: res.data.reason }); return }

    setPeek({ state: 'valid', kind: res.data.kind, email: res.data.email, name: res.data.name })
    setName(res.data.name)
  }, [token])

  useEffect(() => { void check() }, [check])

  const strength = scorePassword(password)
  const mismatch = confirm.length > 0 && password !== confirm
  const canSubmit = password.length >= 10 && !mismatch && !busy

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError(null)

    const res = await api<{ reset: true }>('/api/auth/reset-password', {
      method: 'POST', noAuth: true,
      body: {
        token,
        password,
        ...(peek.state === 'valid' && peek.kind === 'setup' ? { name: name.trim() } : {}),
      },
    })

    setBusy(false)
    if (!res.ok) { setError(res.offline ? 'Cannot reach the Tile Theory server.' : res.error); return }
    setDone(true)
  }

  const isSetup = peek.state === 'valid' && peek.kind === 'setup'

  return (
    <div className="rst">
      <main className="rst__card">
        <div className="rst__brand">H Y B R I D</div>

        {peek.state === 'checking' && (
          <p className="rst__lede rst__lede--wait">Checking this link…</p>
        )}

        {peek.state === 'invalid' && (
          <>
            <h1 className="rst__title">
              {peek.reason === 'expired' ? 'This link has expired'
                : peek.reason === 'used' ? 'This link has already been used'
                  : 'This link is not valid'}
            </h1>
            <p className="rst__lede">
              {peek.reason === 'used'
                ? 'A password has already been set with it. If that was not you, ask your administrator to send a new link.'
                : 'Ask your administrator to send you a new one — links are deliberately short-lived.'}
            </p>
            <button className="rst__submit" onClick={() => { navigate('/'); openAccountSheet() }}>
              Go to sign in
            </button>
          </>
        )}

        {done && (
          <>
            <h1 className="rst__title">{isSetup ? 'Account ready' : 'Password updated'}</h1>
            <p className="rst__lede">
              {isSetup
                ? 'Your Tile Theory account has been created. You can sign in now.'
                : 'Your password has been changed. Every device that was signed in has been signed out.'}
            </p>
            <button className="rst__submit" onClick={() => { navigate('/'); openAccountSheet() }}>
              Sign in
            </button>
          </>
        )}

        {peek.state === 'valid' && !done && (
          <form onSubmit={submit}>
            <h1 className="rst__title">
              {isSetup ? 'Set up your Tile Theory account' : 'Create a new password'}
            </h1>
            <p className="rst__lede">
              {isSetup
                ? 'Choose a password for your account. Your administrator has already set up the rest.'
                : 'Choose a strong password for your account.'}
            </p>

            {/* Locked: the token identifies the account, so this is a fact
                rather than an editable field. Shown because arriving at a
                password form with no idea whose account it is, is unnerving. */}
            <div className="rst__who">
              <span>Account</span>
              <strong>{peek.email}</strong>
            </div>

            {isSetup && (
              <label className="rst__field">
                <span>Your name</span>
                <input name="name" value={name} onChange={(e) => setName(e.target.value)}
                  maxLength={120} autoComplete="name" required />
              </label>
            )}

            <label className="rst__field">
              <span>New password</span>
              <div className="rst__pwwrap">
                <input name="new-password" type={show ? 'text' : 'password'} value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password" autoFocus={!isSetup} required />
                <button type="button" className="rst__peek" onClick={() => setShow((v) => !v)}
                  aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            {password.length > 0 && (
              <div className="rst__strength" aria-live="polite">
                <div className={`rst__bar rst__bar--${strength.level}`}>
                  <span style={{ width: `${strength.pct}%` }} />
                </div>
                <p>{strength.advice}</p>
              </div>
            )}

            <label className="rst__field">
              <span>Confirm password</span>
              <input name="confirm-password" type={show ? 'text' : 'password'} value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password" required />
            </label>

            {mismatch && <div className="rst__error" role="alert">Those two passwords do not match.</div>}
            {error && <div className="rst__error" role="alert">{error}</div>}

            <button className="rst__submit" type="submit" disabled={!canSubmit}>
              {busy ? 'Saving…' : isSetup ? 'Create account' : 'Reset password'}
            </button>
          </form>
        )}
      </main>
    </div>
  )
}

/*
  A password meter that actually means something.

  Length dominates because it genuinely does: a long passphrase beats a short
  string with a symbol bolted on. The advice names the single most useful next
  step rather than listing rules, and the button stays disabled below ten
  characters — the meter is a guide, the minimum is enforced.
*/
function scorePassword(pw: string): { level: 'weak' | 'fair' | 'strong'; pct: number; advice: string } {
  if (!pw) return { level: 'weak', pct: 0, advice: '' }

  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length
  const score = Math.min(100, pw.length * 6 + variety * 8)

  if (pw.length < 10) {
    return { level: 'weak', pct: Math.max(12, score * 0.4), advice: 'Too short — use at least 10 characters.' }
  }
  if (pw.length < 16 && variety < 3) {
    return { level: 'fair', pct: Math.min(64, score), advice: 'Fair. A longer phrase is stronger than adding symbols.' }
  }
  if (pw.length >= 16 || variety >= 3) {
    return { level: 'strong', pct: Math.max(80, score), advice: 'Strong.' }
  }
  return { level: 'fair', pct: score, advice: 'Fair.' }
}
