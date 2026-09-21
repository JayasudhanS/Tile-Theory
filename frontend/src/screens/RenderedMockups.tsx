import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { repository } from '../data/repository'
import { useAuthStore } from '../store/useAuthStore'
import { useUiStore } from '../store/useUiStore'
import { useShareStore } from '../store/useShareStore'
import { useToastStore } from '../store/useToastStore'
import { assetUrl, TileImage } from '../components/TileImage'
import { boardSection, discardMockup, listRendered } from '../data/ttMoodboards'
import { askReason } from '../components/ReasonPrompt'
import type { Product, Render } from '../data/types'
import frameArt from '../assets/scene/frame-new.webp'
import './TTMockup.css'

/*
  RENDERED MOCKUPS — every mockup kept from Free Style and Try IVA Custom.

  TTMockup's own layout, on purpose: one mockup per screen, scrolled sideways,
  the title bottom left and the gold Details bottom right. Details adds what a
  made mockup has and a photographed one does not — which tile the AI put
  where — plus Share (the board, its tiles and this picture, as a PDF by QR or
  WhatsApp) and, for whoever made it or an admin, Delete.

  `?m=<id>` follows the mockup on screen, so coming back from More details in
  the Product Portfolio lands on the same one.
*/

const SOURCE: Record<Render['source'], string> = {
  freestyle: 'Free Style', iva: 'Try IVA Custom', moodboard: 'Moodboard',
}

type Filter = 'all' | 'freestyle' | 'iva'

export function RenderedMockups() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const user = useAuthStore((s) => s.user)
  const openProduct = useUiStore((s) => s.openProduct)
  const shareNow = useShareStore((s) => s.shareNow)
  const push = useToastStore((s) => s.push)

  const [all, setAll] = useState<Render[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(false)

  /*
    The list arrives WITH its position: the mockup named in the address is
    chosen in the same update that delivers the list, so no render ever shows
    the first mockup — which the address would then have been rewritten to.
  */
  useEffect(() => {
    void listRendered().then((r) => {
      const list = r.ok ? r.data : []
      setAt(Math.max(0, list.findIndex((x) => x.id === params.get('m'))))
      setAll(list)
    })
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  const renders = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (all ?? []).filter((r) =>
      (filter === 'all' || r.source === filter)
      && (!q || `${r.name} ${r.description}`.toLowerCase().includes(q)))
  }, [all, filter, query])

  const [at, setAt] = useState(0)
  const atRef = useRef(at)
  atRef.current = at
  const index = Math.min(at, Math.max(0, renders.length - 1))
  const current = renders[index]
  const tiles = useMemo(
    () => (current ? current.productIds.map((id) => repository.getProduct(id)).filter(Boolean) as Product[] : []),
    [current],
  )

  /* -------------------------------------------------------- the scroller */
  const track = useRef<HTMLDivElement>(null)
  const goTo = useCallback((i: number, instant = false) => {
    const el = track.current
    const last = Math.max(0, (el?.children.length ?? 1) - 1)
    const next = Math.min(last, Math.max(0, i))
    setAt(next)
    if (!el) return
    if (instant) el.style.scrollBehavior = 'auto'
    el.scrollLeft = next * el.clientWidth
    if (instant) el.style.scrollBehavior = ''
  }, [])
  const onScroll = () => {
    const el = track.current
    if (!el || el.clientWidth === 0) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i !== atRef.current) { setAt(i) }
  }

  /* Scroll to that mockup once the list is on screen. */
  const opened = useRef(false)
  useLayoutEffect(() => {
    if (opened.current || !all) return
    opened.current = true
    goTo(atRef.current, true)
  }, [all, goTo])

  /* A new filter or search starts at the first result — only when one changed. */
  const lastFilter = useRef({ filter, query })
  useEffect(() => {
    const prev = lastFilter.current
    if (prev.filter === filter && prev.query === query) return
    lastFilter.current = { filter, query }
    goTo(0, true)
  }, [filter, query, goTo])

  useEffect(() => {
    if (!current || params.get('m') === current.id) return
    const next = new URLSearchParams(params)
    next.set('m', current.id)
    setParams(next, { replace: true })
  }, [current?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setDetailsOpen(false); return }
      const t = e.target
      if (t instanceof Element && t.closest('input, textarea, select')) return
      if (e.key === 'ArrowRight') goTo(atRef.current + 1)
      if (e.key === 'ArrowLeft') goTo(atRef.current - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goTo])

  /* ------------------------------------------------------------ actions */
  const canDelete = Boolean(current && user && (user.role === 'admin' || current.createdBy === user.id))

  function share() {
    if (!current) return
    const name = current.name || 'Mockup'
    void shareNow([
      boardSection(`${name} — the board`, current.productIds),
      { kind: 'render', renderId: current.id },
    ], name)
  }

  async function remove() {
    if (!current) return
    const reason = await askReason({
      verb: 'delete', what: current.name || 'this mockup', confirm: 'Delete mockup', danger: true,
      quick: ['Not what the client wanted', 'Wrong tiles', 'Duplicate'],
      detail: 'It leaves Rendered Mockups for good.',
    })
    if (!reason) return
    const res = await discardMockup(current.id, reason)
    if (!res.ok) { push(res.error); return }
    push(`${current.name || 'The mockup'} deleted`)
    setAll((list) => (list ?? []).filter((r) => r.id !== current.id))
  }

  function moreDetails() {
    if (!current) return
    const q = new URLSearchParams({
      tiles: current.productIds.join(','),
      title: current.name || 'Rendered mockup',
      kind: SOURCE[current.source],
      img: current.imageKey,
      back: `/deco/rendered?m=${current.id}`,
    })
    navigate(`/panel?${q.toString()}`)
  }

  return (
    <div className={`mkg ${detailsOpen ? 'is-reading' : ''} ${renders.length === 0 ? 'mkg--empty' : ''}`}>
      <div className="mkg__stage">
        {renders.length > 0 ? (
          <div ref={track} className="mkg__track" onScroll={onScroll} aria-roledescription="carousel" aria-label="Rendered mockups">
            {renders.map((r, i) => (
              <section key={r.id} className="mkg__slide" aria-roledescription="slide" aria-label={`${i + 1} of ${renders.length}: ${r.name}`}>
                {Math.abs(i - index) <= 1 && <Picture render={r} />}
              </section>
            ))}
          </div>
        ) : (
          <div className="mkg__zero">
            {all === null ? <strong>Opening Rendered Mockups…</strong> : (all.length === 0 ? (
              <>
                <strong>No rendered mockups yet</strong>
                <span>Make a board in Free Style or Try IVA Custom, create a mockup, and approve it — it lands here.</span>
                <button onClick={() => navigate('/deco/freestyle')}>Open Free Style</button>
              </>
            ) : (
              <>
                <strong>{query ? `No mockup matches “${query}”` : 'None of that kind yet'}</strong>
                <button onClick={() => { setQuery(''); setFilter('all') }}>Show every mockup</button>
              </>
            ))}
          </div>
        )}
        <span className="mkg__veil" aria-hidden />
      </div>

      <div className="mkg__top">
        <button className="mkg__btn" onClick={() => navigate('/deco')} aria-label="Back to TT Moodboards"><BackIcon /></button>
        <span className="mkg__count">{renders.length > 0 ? `${index + 1} / ${renders.length}` : '0'}</span>
        <div className="mkg__search">
          <SearchGlyph />
          <input autoComplete="off" name="rendered-search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search rendered mockups…" aria-label="Search rendered mockups" />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search">×</button>}
        </div>
        <div className="mkg__view" role="group" aria-label="Which mockups">
          {(['all', 'freestyle', 'iva'] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? 'is-on' : ''} onClick={() => setFilter(f)} aria-pressed={filter === f}>
              {f === 'all' ? 'All' : SOURCE[f]}
            </button>
          ))}
        </div>
      </div>

      {current && (
        <div className="mkg__title" key={`t-${current.id}`}>
          <span className="mkg__rule" aria-hidden />
          <h1>{current.name || 'Mockup'}</h1>
          <p>{SOURCE[current.source]} · {new Date(current.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
        </div>
      )}

      {current && (
        <button className={`mkg__details ${detailsOpen ? 'is-open' : ''}`} onClick={() => setDetailsOpen((v) => !v)}
          aria-expanded={detailsOpen} aria-controls="rm-details">
          {detailsOpen ? <CloseGlyph /> : <InfoGlyph />}
          <span>Details</span>
        </button>
      )}

      {current && detailsOpen && (
        <section id="rm-details" className="mkdet" key={`d-${current.id}`} aria-label={`About ${current.name}`}>
          <div className="mkdet__scroll scroll">
            <span className="mkdet__cat">{SOURCE[current.source]}</span>
            <h2>{current.name || 'Mockup'}</h2>
            {current.description
              ? <p className="mkdet__text">{current.description}</p>
              : <p className="mkdet__text is-empty">No description was given for this mockup.</p>}

            {current.placements.length > 0 && (
              <div className="mkdet__tilesect">
                <h3>Which tile went where</h3>
                <p className="mkdet__text">
                  {current.placements.map((pl) => `${pl.surface}: ${repository.getProduct(pl.productId)?.name ?? '—'}`).join(' · ')}
                </p>
              </div>
            )}

            {tiles.length > 0 && (
              <div className="mkdet__tilesect">
                <h3>Tiles used <em>{tiles.length}</em></h3>
                <div className="mkdet__tiles">
                  {tiles.map((p) => (
                    <button key={p.id} className="mkdet__tile" onClick={() => openProduct(p.id, 'rendered')}
                      aria-label={`${p.name} — open its details`}>
                      <span className="mkdet__tileface"><TileImage product={p} /></span>
                      <span className="mkdet__tilename">{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {canDelete && (
              <div className="mkdet__tilesect">
                <button className="rm__link rm__link--danger" onClick={() => void remove()}>Delete this mockup</button>
              </div>
            )}
          </div>

          <div className="rm__acts">
            {tiles.length > 0 && (
              <button className="mkdet__more rm__half" onClick={moreDetails}>
                More details <span>{tiles.length} tile{tiles.length === 1 ? '' : 's'} in the Portfolio</span>
              </button>
            )}
            <button className="mkdet__more rm__half rm__share" onClick={share}>
              Share <span>PDF · QR or WhatsApp</span>
            </button>
          </div>
        </section>
      )}

      {renders.length > 1 && (
        <div className="mkg__pager">
          <button className="mkg__arrow" onClick={() => goTo(index - 1)} disabled={index === 0} aria-label="Previous mockup"><BackIcon /></button>
          <div className="mkg__pills" role="group" aria-label="Mockup position">
            {renders.map((r, i) => (
              <button key={r.id} className={i === index ? 'is-on' : ''} onClick={() => goTo(i)} aria-label={r.name}
                aria-current={i === index ? 'true' : undefined} />
            ))}
          </div>
          <button className="mkg__arrow" onClick={() => goTo(index + 1)} disabled={index >= renders.length - 1} aria-label="Next mockup"><FwdIcon /></button>
        </div>
      )}
    </div>
  )
}

/* Landscape fills the screen; upright is shown whole over a blurred copy. */
function Picture({ render }: { render: Render }) {
  const [upright, setUpright] = useState(false)
  const src = assetUrl(render.imageKey, 'full')
  return (
    <div className={`mkpic ${upright ? 'is-upright' : ''}`}>
      <span className="mkpic__window">
        {upright && <img className="mkpic__fill" src={src} alt="" aria-hidden />}
        <img className="mkpic__img" src={src} alt={render.name} draggable={false}
          onLoad={(e) => setUpright(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight) < 1.2)} />
      </span>
      <img className="mkpic__frame" src={frameArt} alt="" aria-hidden draggable={false} />
    </div>
  )
}

const CG = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function BackIcon() { return <svg viewBox="0 0 24 24" {...CG}><path d="M15 5l-7 7 7 7" /></svg> }
function FwdIcon() { return <svg viewBox="0 0 24 24" {...CG}><path d="M9 5l7 7-7 7" /></svg> }
function SearchGlyph() { return <svg viewBox="0 0 24 24" {...CG}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function InfoGlyph() { return <svg viewBox="0 0 24 24" {...CG}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.2" /><circle cx="12" cy="7.8" r=".6" fill="currentColor" /></svg> }
function CloseGlyph() { return <svg viewBox="0 0 24 24" {...CG}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg> }
