import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Design } from '../../data/types'
import { boardSection, boardTiles, moodboardCode, numberedName } from '../../data/ttMoodboards'
import { useShareStore } from '../../store/useShareStore'
import { useAuthStore } from '../../store/useAuthStore'
import { MiniTray } from './MiniTray'
import '../SelectionShare.css'

/*
  SHARE SEVERAL MOODBOARDS AT ONCE — one PDF, one QR, every chosen board in it.

  Each board is its own unit in the document (its picture, a card for every
  tile, then the mockups made from it), one after the other, under one cover
  that carries the company's details and the customer's. The customer's name,
  phone and address are typed here, before the PDF is made.
*/

/** The most boards one document holds: each is several pages of pictures. */
export const MAX_BOARDS_PER_SHARE = 12

export function MultiBoardShare({ boards, onRemove, onClose, onShared }: {
  /** The chosen boards, in the order they were ticked. */
  boards: Design[]
  onRemove: (id: string) => void
  onClose: () => void
  /** The share was made: the QR is on screen. */
  onShared: () => void
}) {
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const {
    clientName, projectName, clientPhone, clientAddress,
    setClientName, setProjectName, setClientPhone, setClientAddress, shareNow,
  } = useShareStore()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /* Nothing left to share: the dialog has no reason to stay. */
  useEffect(() => { if (boards.length === 0) onClose() }, [boards.length, onClose])

  function share() {
    const sections = boards.map((b) => boardSection(numberedName(b), boardTiles(b), b.id, b.items))
    const n = boards.length
    void shareNow(sections, n === 1 ? numberedName(boards[0]) : `${n} moodboards`)
    onShared()
  }

  return (
    <div className="sels" role="dialog" aria-modal="true" aria-label="Share the selected moodboards">
      <div className="sels__scrim" onClick={onClose} />
      <section className="sels__panel">
        <header className="sels__head">
          <div>
            <span className="sels__kicker">TT Moodboards</span>
            <h2>Share {boards.length} moodboard{boards.length === 1 ? '' : 's'}</h2>
          </div>
          <button className="sels__x" onClick={onClose} aria-label="Close">×</button>
        </header>

        <div className="sels__body scroll">
          <ul className="sels__list">
            {boards.map((b) => {
              const n = boardTiles(b).length
              return (
                <li key={b.id}>
                  <span className="sels__face"><MiniTray design={b} /></span>
                  <span className="sels__what">
                    <b>{b.number ? moodboardCode(b.number) : b.name}</b>
                    <em>{b.name !== moodboardCode(b.number) ? `${b.name} · ` : ''}{n} tile{n === 1 ? '' : 's'}</em>
                  </span>
                  <span />
                  <button className="sels__remove" onClick={() => onRemove(b.id)} aria-label={`Remove ${numberedName(b)}`}>×</button>
                </li>
              )
            })}
          </ul>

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
          <p className="sels__from">
            The PDF is signed <b>{user?.name ?? 'with your name'}</b>
            {user?.phone
              ? <> · <b>{user.phone}</b></>
              : <> — no phone number yet. <button onClick={() => { onClose(); navigate('/account') }}>Add your number</button> so it prints on the PDF.</>}
          </p>
        </div>

        <footer className="sels__foot">
          <button className="sels__ghost" onClick={onClose}>Cancel</button>
          <button className="sels__primary" onClick={share}>Create PDF &amp; QR</button>
        </footer>
      </section>
    </div>
  )
}
