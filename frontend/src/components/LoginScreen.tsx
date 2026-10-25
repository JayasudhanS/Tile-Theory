import { useState } from 'react'
import { useAuthStore } from '../store/useAuthStore'
import { refreshCatalogue } from '../data/repository'
import heroImg from '../assets/showroom/showroom-hero.webp'
import './LoginScreen.css'

/*
  THE DOOR. Nobody uses Tile Theory without a login, and nobody makes their
  own: an Admin creates every one — Admin or Sales person — and hands over the
  username and password. So this page has exactly one thing to do: sign in.
  No request access, no carrying on without an account, no email recovery; a
  forgotten password is set again by an Admin.
*/

export function LoginScreen() {
  const { login, busy, error, clearError } = useAuthStore()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const ok = await login(username.trim(), password)
    if (ok) {
      setPassword('')
      /* The catalogue needs a login too, so it is fetched now. */
      void refreshCatalogue()
    }
  }

  return (
    <main className="login">
      <img className="login__bg" src={heroImg} alt="" aria-hidden />
      <div className="login__veil" aria-hidden />

      <form className="login__card" onSubmit={submit} aria-label="Sign in to Tile Theory">
        <div className="login__brand">
          <span className="login__mark" aria-hidden>[T]</span>
          <span className="login__word">Tile Theory</span>
        </div>
        <p className="login__tag">The digital tile experience centre</p>

        <h1 className="login__title">Sign in</h1>

        <label className="login__field">
          <span>Username</span>
          <input name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
            value={username} onChange={(e) => { setUsername(e.target.value); if (error) clearError() }}
            autoFocus required />
        </label>

        <label className="login__field">
          <span>Password</span>
          <div className="login__pw">
            <input name="password" aria-label="Password" type={show ? 'text' : 'password'} autoComplete="current-password"
              value={password} onChange={(e) => { setPassword(e.target.value); if (error) clearError() }} required />
            <button type="button" className="login__peek" onClick={() => setShow((v) => !v)}
              aria-label={show ? 'Hide password' : 'Show password'}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
        </label>

        {error && <div className="login__error" role="alert">{error}</div>}

        <button className="login__submit" type="submit" disabled={busy || !username.trim() || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>

        <p className="login__note">
          Your login is created by your Admin. Forgotten your password? Ask an Admin to set a new one.
        </p>
      </form>
    </main>
  )
}
