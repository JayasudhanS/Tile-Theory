import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useShareStore } from '../store/useShareStore'
import { useAuthStore } from '../store/useAuthStore'
import './SelectionShare.css'

/*
  NAME THE SHARE — before a generated picture goes to a customer.

  A mockup made in Moodboards, Free Style or Rendered Mockups is shared as a
  PDF and a QR. The salesperson gives it the name the customer will know it by
  — "Kids bedroom", "Modern bathroom" — and that name is the title of the PDF
  and of the page the QR opens. The customer's details can be filled in here
  too, so everything the document says is typed in one place.
*/

export function ShareNameDialog({ initial, heading = 'Name this share', onConfirm, onClose }: {
  /** What the name field starts with. */
  initial?: string
  heading?: string
  onConfirm: (name: string) => void
  onClose: () => void
}) {
  const user = useAuthStore((s) => s.user)
  const {
    clientName, projectName, clientPhone, clientAddress,
    setClientName, setProjectName, setClientPhone, setClientAddress,
  } = useShareStore()
  const [name, setName] = useState(initial ?? '')
  const [touched, setTouched] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const clean = name.trim()
  function submit() {
    if (!clean) { setTouched(true); input.current?.focus(); return }
    onConfirm(clean)
  }

  return (
    <div className="sels" role="dialog" aria-modal="true" aria-label={heading}>
      <div className="sels__scrim" onClick={onClose} />
      <section className="sels__panel" style={{ width: 'min(560px, 100%)' }}>
        <header className="sels__head">
          <div>
            <span className="sels__kicker">Share</span>
            <h2>{heading}</h2>
          </div>
          <button className="sels__x" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="sels__body scroll" onSubmit={(e) => { e.preventDefault(); submit() }}>
          <div className="sels__fields" style={{ gridTemplateColumns: '1fr' }}>
            <label>
              <span>Name <em>shown as the title of the PDF</em></span>
              <input ref={input} name="share-name" autoComplete="off" maxLength={120} value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={touched && !clean}
                placeholder="e.g. Kids bedroom, Modern bathroom" />
            </label>
            {touched && !clean && <p className="sels__error" role="alert">Give this share a name — it is the title the customer sees.</p>}
          </div>

          <div className="sels__fields">
            <label>
              <span>Customer name <em>optional</em></span>
              <input name="client-name" autoComplete="off" value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="e.g. Meera Raghavan" />
            </label>
            <label>
              <span>Project <em>optional</em></span>
              <input name="project-name" autoComplete="off" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Lobby refit" />
            </label>
            <label>
              <span>Customer phone <em>optional</em></span>
              <input name="client-phone" type="tel" inputMode="tel" autoComplete="off" value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} placeholder="e.g. +91 98765 43210" />
            </label>
            <label>
              <span>Customer address <em>optional</em></span>
              <input name="client-address" autoComplete="off" value={clientAddress} onChange={(e) => setClientAddress(e.target.value)} placeholder="e.g. 12 Lake View Road, Chennai" />
            </label>
          </div>
          <p className="sels__from">The PDF is signed <b>{user?.name ?? 'with your name'}</b>{user?.phone ? <> · <b>{user.phone}</b></> : null}.</p>
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>

        <footer className="sels__foot">
          <button className="sels__ghost" onClick={onClose}>Cancel</button>
          <button className="sels__primary" onClick={submit}>Create PDF &amp; QR</button>
        </footer>
      </section>
    </div>
  )
}

/**
 * Ask for a name, then run the share. `ask(initial, run)` opens the dialog;
 * render `dialog` somewhere in the screen.
 */
export function useShareName(): {
  ask: (initial: string, run: (name: string) => void) => void
  dialog: ReactNode
} {
  const [pending, setPending] = useState<null | { initial: string; run: (name: string) => void }>(null)
  const ask = useCallback((initial: string, run: (name: string) => void) => setPending({ initial, run }), [])
  const dialog = pending
    ? <ShareNameDialog initial={pending.initial} onClose={() => setPending(null)}
        onConfirm={(name) => { const run = pending.run; setPending(null); run(name) }} />
    : null
  return { ask, dialog }
}
