import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository } from '../data/repository'
import { MODULES, type ModuleId, type StudioModule } from '../data/modules'
import { useUiStore } from '../store/useUiStore'
import { useAuthStore } from '../store/useAuthStore'
import { openAccountSheet } from '../components/AccountSheet'
import { WebIcon } from './SpiderGrid'
import { APP_VERSION } from '../version'
import plinthPortfolio from '../assets/home/plinth-portfolio.webp'
import plinthCollections from '../assets/home/plinth-collections.webp'
import plinthShelf from '../assets/home/plinth-shelf.webp'
import plinthMockup from '../assets/home/plinth-mockup.webp'
import plinthMoodboards from '../assets/home/plinth-moodboards.webp'
import plinthShowroom from '../assets/home/plinth-showroom.webp'
import './Home.css'

/*
  HOME — the showroom table.

  Every studio is a tablet on a stone plinth, standing on the table in the
  room photograph. The row scrolls sideways along the table: a swipe on the
  iPad, the mouse wheel or a drag on Windows.
*/

const ORDER: ModuleId[] = ['ipanel', 'icollection', 'ishelf', 'imockup', 'decode', 'imeta']

const PLINTH: Record<ModuleId, string> = {
  ipanel: plinthPortfolio,
  icollection: plinthCollections,
  ishelf: plinthShelf,
  imockup: plinthMockup,
  decode: plinthMoodboards,
  imeta: plinthShowroom,
}

/* Where the table was left, so coming back from a studio does not rewind it. */
let tableScroll = 0

export function Home() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const authUser = useAuthStore((s) => s.user)
  const isAdmin = authUser?.role === 'admin'

  const [index, setIndex] = useState(false)
  const [pending, setPending] = useState<StudioModule | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)

  useTableScroll(root, row)

  useEffect(() => {
    if (!index && !pending) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setIndex(false); setPending(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, pending])

  const products = repository.allProducts()
  const built = MODULES.filter((m) => m.available).length

  const studios = ORDER
    .map((id) => MODULES.find((m) => m.id === id))
    .filter((m): m is StudioModule => !!m && (m.available || !presentMode))

  const open = (m: StudioModule) => {
    if (m.available) navigate(m.route)
    else setPending(m)
  }

  return (
    <div className={`thome ${presentMode ? 'thome--present' : ''}`} ref={root}>
      <header className="thome__top">
        <button className="thome__brand" onClick={() => navigate('/')} aria-label="Tile Theory home">
          <span className="thome__mark" aria-hidden>[T]</span>
          <span className="thome__word">Tile Theory</span>
        </button>

        {!presentMode && (
          <button className="thome__round thome__round--web" onClick={() => navigate('/spidergrid')}
            aria-label="SpiderGrid" title="SpiderGrid">
            <WebIcon />
          </button>
        )}

        <span className="thome__grow" />

        {!presentMode && (
          <div className="thome__utils">
            <button className="thome__search" onClick={() => navigate('/panel')} aria-label="Search the catalogue">
              <SearchIcon />
              <span>Search products, collections…</span>
            </button>
            {isAdmin && (
              <button className="thome__round" onClick={() => navigate('/admin')} aria-label="Admin portal">
                <GearIcon />
              </button>
            )}
            <button className="thome__round" onClick={openAccountSheet} aria-label="Account">
              <UserIcon />
            </button>
          </div>
        )}
      </header>

      <div className="thome__words">
        <span>Design</span>
        <span>Visualise</span>
        <span>Create</span>
        <span>Belong</span>
        <i aria-hidden />
      </div>

      <section className="thome__hero">
        <p className="thome__welcome">Welcome to</p>
        <h1 className="thome__title">
          Tile <span className="thome__theory">Theory</span>
        </h1>
        <p className="thome__tag">The digital tile experience centre</p>
        <span className="thome__rule" aria-hidden />
        <p className="thome__blurb">
          Explore. Visualise. Create.
          <br />
          Everything you need to design beautiful spaces.
        </p>
      </section>

      <nav className="thome__table" aria-label="Studios">
        <div className="thome__row" ref={row}>
          {studios.map((m, i) => (
            <button
              key={m.id}
              className={`thome__plinth ${m.available ? '' : 'is-pending'}`}
              style={{ ['--i' as string]: i }}
              onClick={() => open(m)}
              aria-label={`${m.name}, ${m.studio}${m.available ? '' : ' (not built yet)'}`}
            >
              <img src={PLINTH[m.id]} alt="" draggable={false} decoding="async" />
              {!m.available && <span className="thome__flag">Pending</span>}
            </button>
          ))}
        </div>
      </nav>

      {!presentMode && (
        <footer className="thome__foot">
          <div className="thome__status">
            <span className="thome__live"><i aria-hidden /> {products.length} products loaded</span>
            <span className="thome__sep" aria-hidden>|</span>
            <span className="thome__soft">{authUser ? `Signed in as ${authUser.name}` : 'Not signed in'}</span>
            <span className="thome__sep" aria-hidden>|</span>
            <span>{built} of {MODULES.length} studios built</span>
          </div>

          <div className="thome__footacts">
            <button className="thome__pill" onClick={() => navigate(isAdmin ? '/deco/moodboards/new' : '/deco/freestyle')}>
              <i className="thome__sun" aria-hidden />
              {isAdmin ? 'New moodboard' : 'Free Style'}
            </button>
            <button className="thome__pill" onClick={() => setIndex(true)} aria-expanded={index}>
              <GridIcon /> All studios
            </button>
            <span className="thome__ver">v{APP_VERSION}</span>
          </div>
        </footer>
      )}

      {index && (
        <div className="thome__veil" role="dialog" aria-modal="true" aria-label="All studios" onClick={() => setIndex(false)}>
          <div className="thome__sheet" onClick={(e) => e.stopPropagation()}>
            <header className="thome__sheethead">
              <h2>All studios</h2>
              <button className="thome__close" onClick={() => setIndex(false)} aria-label="Close"><CloseIcon /></button>
            </header>
            {studios.map((m) => (
              <button
                key={m.id}
                className={`thome__indexrow ${m.available ? '' : 'is-pending'}`}
                onClick={() => { setIndex(false); open(m) }}
              >
                <i style={{ background: m.accent }} aria-hidden />
                <strong>{m.name}</strong>
                <em>{m.studio}</em>
                <span>{m.available ? m.count() : 'Pending'}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {pending && (
        <div className="thome__veil" role="dialog" aria-modal="true" aria-label={pending.name} onClick={() => setPending(null)}>
          <div className="thome__sheet thome__sheet--small" onClick={(e) => e.stopPropagation()}>
            <span className="thome__sheetkicker">Not built yet</span>
            <h2>{pending.name}</h2>
            <p className="thome__sheetstudio">{pending.studio}</p>
            {pending.pending && <p className="thome__sheettext">{pending.pending}</p>}
            <button className="thome__pill thome__pill--solid" onClick={() => setPending(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  )
}

/*
  THE TABLE SCROLLS SIDEWAYS.

  Touch keeps the iPad's own momentum scrolling. A mouse wheel anywhere on the
  page moves the table (the page itself never scrolls), eased so a notch glides
  rather than jumps. A mouse can also drag the table; a drag never counts as a
  tap on the plinth it started on.
*/
function useTableScroll(
  root: React.RefObject<HTMLDivElement>,
  row: React.RefObject<HTMLDivElement>,
) {
  useEffect(() => {
    const page = root.current
    const el = row.current
    if (!page || !el) return

    el.scrollLeft = tableScroll
    let pos = el.scrollLeft
    let target = pos
    let frame = 0

    const max = () => Math.max(0, el.scrollWidth - el.clientWidth)
    const clamp = (v: number) => Math.min(max(), Math.max(0, v))

    const glide = () => {
      const d = target - pos
      if (Math.abs(d) < 0.5) {
        pos = target
        el.scrollLeft = pos
        frame = 0
        return
      }
      pos += d * 0.16
      el.scrollLeft = pos
      frame = requestAnimationFrame(glide)
    }
    const glideTo = (v: number) => {
      if (!frame) { pos = el.scrollLeft; target = pos }
      target = clamp(v)
      if (!frame) frame = requestAnimationFrame(glide)
    }

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || max() === 0) return
      if ((e.target as HTMLElement).closest('[role="dialog"]')) return
      /* Sideways on a trackpad already scrolls the row natively. */
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1
      glideTo((frame ? target : el.scrollLeft) + e.deltaY * unit * 1.2)
    }

    /* Drag with a mouse. Touch and pen are left to the browser. */
    let down = false
    let dragged = false
    let startX = 0
    let startLeft = 0
    let lastX = 0
    let lastT = 0
    let velocity = 0

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return
      down = true
      dragged = false
      startX = lastX = e.clientX
      lastT = e.timeStamp
      startLeft = el.scrollLeft
      velocity = 0
      if (frame) { cancelAnimationFrame(frame); frame = 0 }
    }
    const onMove = (e: PointerEvent) => {
      if (!down) return
      const dx = e.clientX - startX
      if (!dragged && Math.abs(dx) > 6) {
        dragged = true
        el.setPointerCapture(e.pointerId)
        el.classList.add('is-dragging')
      }
      if (!dragged) return
      el.scrollLeft = startLeft - dx
      const dt = e.timeStamp - lastT
      if (dt > 0) velocity = (e.clientX - lastX) / dt
      lastX = e.clientX
      lastT = e.timeStamp
    }
    const onUp = (e: PointerEvent) => {
      if (!down) return
      down = false
      if (!dragged) return
      el.classList.remove('is-dragging')
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      /* Let the table run on a little, the way a flick does on the iPad. */
      glideTo(el.scrollLeft - velocity * 260)
    }
    const swallowClick = (e: MouseEvent) => {
      if (!dragged) return
      e.preventDefault()
      e.stopPropagation()
      dragged = false
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      const first = el.querySelector<HTMLElement>('.thome__plinth')
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0
      const step = first ? first.offsetWidth + gap : el.clientWidth / 3
      e.preventDefault()
      glideTo((frame ? target : el.scrollLeft) + (e.key === 'ArrowRight' ? step : -step))
    }

    const remember = () => { tableScroll = el.scrollLeft }

    page.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    el.addEventListener('click', swallowClick, true)
    el.addEventListener('keydown', onKey)
    el.addEventListener('scroll', remember, { passive: true })

    return () => {
      if (frame) cancelAnimationFrame(frame)
      page.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('click', swallowClick, true)
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('scroll', remember)
    }
  }, [root, row])
}

/* ------------------------------------------------------------------ icons */

const L = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function SearchIcon() { return <svg viewBox="0 0 24 24" {...L}><circle cx="10.8" cy="10.8" r="6.6" /><path d="M15.8 15.8l4.6 4.6" /></svg> }
function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="8.2" r="3.9" />
      <path d="M4.6 19.6c.9-3.9 3.8-6 7.4-6s6.5 2.1 7.4 6c.12.5-.26.9-.77.9H5.37c-.51 0-.89-.4-.77-.9z" />
    </svg>
  )
}
function GridIcon() { return <svg viewBox="0 0 24 24" {...L} strokeWidth={1.6}><rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" /></svg> }
function CloseIcon() { return <svg viewBox="0 0 24 24" {...L}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg> }
function GearIcon() { return <svg viewBox="0 0 24 24" {...L} strokeWidth={1.6}><circle cx="12" cy="12" r="3.1" /><path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.6 1.6 0 0 0 15 19.4a1.6 1.6 0 0 0-1 1.47V21a2 2 0 1 1-4 0v-.09A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.77.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.6 1.6 0 0 0 4.6 15a1.6 1.6 0 0 0-1.47-1H3a2 2 0 1 1 0-4h.09A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.33-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.6 1.6 0 0 0 9 4.6a1.6 1.6 0 0 0 1-1.47V3a2 2 0 1 1 4 0v.09A1.6 1.6 0 0 0 15 4.6a1.6 1.6 0 0 0 1.77-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.6 1.6 0 0 0 19.4 9a1.6 1.6 0 0 0 1.47 1H21a2 2 0 1 1 0 4h-.09a1.6 1.6 0 0 0-1.47 1z" /></svg> }
