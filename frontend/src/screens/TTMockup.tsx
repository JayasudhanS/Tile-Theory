import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Room } from '../data/types'
import { repository, getCatalogueVersion } from '../data/repository'
import { useUiStore } from '../store/useUiStore'
import { assetUrl, TileImage } from '../components/TileImage'
import { RoomCategoryIcon } from '../components/RoomCategoryIcon'
import { openAccountSheet } from '../components/AccountSheet'
import frameArt from '../assets/scene/frame-new.webp'
import './TTMockup.css'

/* three.js is ~150KB gzipped and only the 360° view needs it, so it loads the
   first time someone switches to 360° rather than at app boot. */
const PanoSphere = lazy(() =>
  import('../components/PanoSphere').then((m) => ({ default: m.PanoSphere })),
)

/*
  TTMOCKUP — pictures of finished rooms, filed by category.

  The admin adds each mockup with a "+" (Admin → Mockups): the picture, a name,
  a category, a description, and the tiles used in it, picked from the Product
  Portfolio. This screen shows them.

  ── ONE MOCKUP PER SCREEN, SIDEWAYS ────────────────────────────────────────

  Every mockup is a full-screen page in a horizontal scroller: swipe on the
  iPad, the arrows either side of the position pills, ← → on a keyboard, or the
  mouse wheel. The owner asked for the thumbnail deck to go — the picture is
  the point, and a strip of small pictures under it was competing with it.

  ── DETAILS ────────────────────────────────────────────────────────────────

  Bottom right, on the title's line: the name sits left, the button that tells
  you about it sits right, and nothing else shares that band. It opens a card
  from the same corner with the description and the tiles used; a tile opens
  its product panel, and MORE DETAILS opens the Product Portfolio showing only
  this mockup's tiles, with a way straight back to this mockup.

  ── WHERE YOU ARE IS IN THE ADDRESS ────────────────────────────────────────

  `?m=<mockup id>` follows the mockup on screen, so leaving for the Portfolio
  and coming back — by its back button or the browser's — returns to the same
  mockup rather than the first.
*/
export function TTMockup() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [category, setCategory] = useState<string | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const presentMode = useUiStore((s) => s.presentMode)
  const openProduct = useUiStore((s) => s.openProduct)
  const version = getCatalogueVersion()

  /* Only mockups with a picture: one without has nothing to show yet. */
  const all = useMemo(() => repository.allMockups(), [version])
  const categories = useMemo(() => repository.mockupCategories(), [version])

  const mockups = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((r) =>
      (!category || r.category === category)
      && (!q || `${r.name} ${r.category} ${r.description}`.toLowerCase().includes(q)))
  }, [all, category, query])

  /* The mockup named in the address, if any, is where the screen opens. */
  const [at, setAt] = useState(() => {
    const wanted = params.get('m')
    return Math.max(0, all.findIndex((r) => r.id === wanted))
  })
  const atRef = useRef(at)
  atRef.current = at

  const index = Math.min(at, Math.max(0, mockups.length - 1))
  const room: Room | undefined = mockups[index]
  const tiles = useMemo(() => (room ? repository.mockupTiles(room) : []), [room, version])

  /*
    PICTURE OR 360°.

    The picture is the mockup; a 360° panorama, when one has been added, is a
    switch on top of it. The mode is kept while moving between mockups, and a
    mockup without a panorama simply shows its picture, with no switch offered.
    While the sphere is up the scroller is locked, because a drag has to turn
    the room rather than change the mockup — the arrows still move on.
  */
  const [mode, setMode] = useState<'photo' | 'pano'>('photo')
  const showPano = mode === 'pano' && Boolean(room?.panoKey)

  /* ------------------------------------------------------------ the scroller */

  const track = useRef<HTMLDivElement>(null)

  /*
    Moving is ASSIGNING scrollLeft. The container's CSS `scroll-behavior:
    smooth` animates it; a scheduled smooth scroll from script needs frames,
    and when none come (a background tab, a non-compositing pane) it simply
    never arrives. `instant` jumps without the animation — for opening on a
    remembered mockup, a new filter, or a resize.
  */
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

  /* A swipe or a trackpad scroll moves the page; the page decides the index. */
  const onScroll = () => {
    const el = track.current
    if (!el || el.clientWidth === 0) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i !== atRef.current) setAt(i)
  }

  /* Open on the remembered mockup without sliding past the others. */
  useLayoutEffect(() => { goTo(atRef.current, true) }, [goTo])

  /*
    A new filter or search starts again at the first result — only when one
    actually CHANGED. "Skip the first run" is not the same thing: React runs
    effects twice on mount in development, and the second run undid the
    remembered mockup, so coming back from the Portfolio landed on the first.
  */
  const lastFilter = useRef({ category, query })
  useEffect(() => {
    const prev = lastFilter.current
    if (prev.category === category && prev.query === query) return
    lastFilter.current = { category, query }
    goTo(0, true)
  }, [category, query, goTo])

  /* A rotated iPad changes the page width; stay on the same mockup. Re-bound
     when the scroller comes back after a search that matched nothing. */
  const hasTrack = mockups.length > 0
  useEffect(() => {
    const el = track.current
    if (!el) return
    const ro = new ResizeObserver(() => goTo(atRef.current, true))
    ro.observe(el)
    return () => ro.disconnect()
  }, [goTo, hasTrack])

  /* And the other way: an address that names a different mockup while this
     screen is already open (a link, forward/back) moves the screen to it. */
  const wanted = params.get('m')
  useEffect(() => {
    if (!wanted || wanted === room?.id) return
    const i = mockups.findIndex((r) => r.id === wanted)
    if (i >= 0) goTo(i, true)
  }, [wanted])  // eslint-disable-line react-hooks/exhaustive-deps

  /* The address follows the mockup on screen. Replaced, not pushed, so the
     browser's back button leaves TTMockup instead of stepping through it. */
  useEffect(() => {
    if (!room || params.get('m') === room.id) return
    const next = new URLSearchParams(params)
    next.set('m', room.id)
    setParams(next, { replace: true })
  }, [room?.id])  // eslint-disable-line react-hooks/exhaustive-deps

  /*
    A mouse wheel turns vertical travel into the next or previous mockup. One
    notch, one mockup: without the pause a single flick would run through the
    whole set. A trackpad's own sideways scroll is left to the browser.
  */
  const wheelAt = useRef(0)
  const onWheel = (e: React.WheelEvent) => {
    if (showPano || Math.abs(e.deltaY) <= Math.abs(e.deltaX) || Math.abs(e.deltaY) < 20) return
    const now = Date.now()
    if (now - wheelAt.current < 480) return
    wheelAt.current = now
    goTo(atRef.current + (e.deltaY > 0 ? 1 : -1))
  }

  /* Keys: ← → move, Escape closes whatever floats over the picture. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setDetailsOpen(false); setFilterOpen(false); return }
      const t = e.target
      if (t instanceof Element && t.closest('input, textarea, select')) return
      if (e.key === 'ArrowRight') goTo(atRef.current + 1)
      if (e.key === 'ArrowLeft') goTo(atRef.current - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goTo])

  return (
    <div className={`mkg ${filterOpen ? 'is-filtering' : ''} ${detailsOpen ? 'is-reading' : ''}`}>
      {/* ------------------------------------------------ the pictures */}
      <div className="mkg__stage">
        {mockups.length > 0 ? (
          <div
            ref={track}
            className={`mkg__track ${showPano ? 'is-locked' : ''}`}
            onScroll={onScroll}
            onWheel={onWheel}
            aria-roledescription="carousel"
            aria-label="Mockups"
          >
            {mockups.map((r, i) => (
              <section
                key={r.id}
                className="mkg__slide"
                aria-roledescription="slide"
                aria-label={`${i + 1} of ${mockups.length}: ${r.name}`}
              >
                {i === index && showPano ? (
                  <Suspense fallback={<div className="mkg__loading">Opening the 360° view…</div>}>
                    <PanoSphere key={`pano-${r.id}`} room={r} interactive />
                  </Suspense>
                ) : Math.abs(i - index) <= 1 ? (
                  /* Only this mockup and its neighbours load their picture, so
                     a long set does not pull every full-size image at once. */
                  <MockupPicture room={r} />
                ) : null}
              </section>
            ))}
          </div>
        ) : (
          <div className="mkg__zero">
            {all.length === 0 ? (
              <>
                <strong>No mockups yet</strong>
                <span>Add the first one in the admin portal — a picture, a name, a category and a description.</span>
                <button onClick={() => navigate('/admin/mockups')}>Open Admin · Mockups</button>
              </>
            ) : (
              <>
                <strong>{query ? `No mockup matches “${query}”` : 'No mockups in this category'}</strong>
                <button onClick={() => { setQuery(''); setCategory(null) }}>Show every mockup</button>
              </>
            )}
          </div>
        )}
        <span className="mkg__veil" aria-hidden />
      </div>

      {!presentMode && (
        <>
          {/* ------------------------------------------------------- top bar */}
          <div className="mkg__top">
            <button className="mkg__btn" onClick={() => navigate('/')} aria-label="Home">
              <BackIcon />
            </button>

            <span className="mkg__count">
              <LayersGlyph />
              {mockups.length > 0 ? `${index + 1} / ${mockups.length}` : '0'}
            </span>

            <div className="mkg__search">
              <SearchGlyph />
              <input autoComplete="off"
                name="mockup-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search mockups…"
                aria-label="Search mockups"
              />
              {query && (
                <button onClick={() => setQuery('')} aria-label="Clear search">×</button>
              )}
            </div>

            {/* Offered only where there is a panorama to switch to. */}
            {room?.panoKey && (
              <div className="mkg__view" role="group" aria-label="Show this mockup as">
                <button className={mode === 'photo' ? 'is-on' : ''} onClick={() => setMode('photo')}
                  aria-pressed={mode === 'photo'}>
                  <PhotoGlyph /> Picture
                </button>
                <button className={mode === 'pano' ? 'is-on' : ''} onClick={() => setMode('pano')}
                  aria-pressed={mode === 'pano'}>
                  <SphereGlyph /> 360°
                </button>
              </div>
            )}

            <button
              className={`mkg__btn ${filterOpen ? 'is-on' : ''} ${category ? 'is-set' : ''}`}
              onClick={() => setFilterOpen((v) => !v)}
              aria-label="Filter by category"
              aria-expanded={filterOpen}
            >
              <FilterGlyph />
            </button>
            <button className="mkg__btn" onClick={openAccountSheet} aria-label="Account">
              <PersonGlyph />
            </button>
          </div>


          {/* ------------------------------------------ the title, bottom left */}
          {room && (
            <div className="mkg__title" key={`t-${room.id}`}>
              <span className="mkg__rule" aria-hidden />
              <h1>{room.name}</h1>
              <p>
                {room.category}
                {showPano && ' · 360° — drag to look around'}
              </p>
            </div>
          )}

          {/* --------------------------------------- details, bottom right */}
          {room && (
            <button
              className={`mkg__details ${detailsOpen ? 'is-open' : ''}`}
              onClick={() => setDetailsOpen((v) => !v)}
              aria-expanded={detailsOpen}
              aria-controls="mkg-details"
            >
              {detailsOpen ? <CloseGlyph /> : <InfoGlyph />}
              <span>Details</span>
            </button>
          )}

          {room && detailsOpen && (
            /* Keyed on the mockup so moving on while it is open fades the new
               words in rather than swapping them under the reader. */
            <section id="mkg-details" className="mkdet" key={`d-${room.id}`} aria-label={`About ${room.name}`}>
              <div className="mkdet__scroll scroll">
                <span className="mkdet__cat">
                  <span className="mkdet__caticon" aria-hidden><RoomCategoryIcon name={room.category} /></span>
                  {room.category}
                </span>
                <h2>{room.name}</h2>
                {room.description
                  ? <p className="mkdet__text">{room.description}</p>
                  : <p className="mkdet__text is-empty">No description has been written for this mockup yet.</p>}

                {tiles.length > 0 && (
                  <div className="mkdet__tilesect">
                    <h3>Tiles used <em>{tiles.length}</em></h3>
                    <div className="mkdet__tiles">
                      {tiles.map((p) => (
                        <button key={p.id} className="mkdet__tile" onClick={() => openProduct(p.id, 'ttmockup')}
                          aria-label={`${p.name} — open its details`}>
                          <span className="mkdet__tileface"><TileImage product={p} /></span>
                          <span className="mkdet__tilename">{p.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Its room in the Mockup Hall — only a mockup with a
                    picture has one. */}
                {room.renderKey && (
                  <div className="mkdet__tilesect">
                    <button className="rm__link" onClick={() => navigate(`/meta?m=${room.id}`)}>
                      Walk to it in the Mockup Hall →
                    </button>
                  </div>
                )}

                {room.panoKey && (
                  <p className="mkdet__pano">
                    <SphereGlyph />
                    {showPano ? 'Showing the 360° view' : 'There is a 360° view — switch at the top'}
                  </p>
                )}
              </div>

              {/* The way into the Portfolio, showing this mockup's tiles alone. */}
              {tiles.length > 0 && (
                <button className="mkdet__more" onClick={() => navigate(`/panel?mockup=${room.id}`)}>
                  More details
                  <span>{tiles.length} tile{tiles.length === 1 ? '' : 's'} in the Product Portfolio</span>
                </button>
              )}
            </section>
          )}

          {/* ------------------------------------------- where you are */}
          {mockups.length > 1 && (
            <div className="mkg__pager">
              <button className="mkg__arrow" onClick={() => goTo(index - 1)} disabled={index === 0}
                aria-label="Previous mockup"><BackIcon /></button>
              <div className="mkg__pills" role="group" aria-label="Mockup position">
                {mockups.map((r, i) => (
                  <button
                    key={r.id}
                    className={i === index ? 'is-on' : ''}
                    onClick={() => goTo(i)}
                    aria-label={r.name}
                    aria-current={i === index ? 'true' : undefined}
                  />
                ))}
              </div>
              <button className="mkg__arrow" onClick={() => goTo(index + 1)} disabled={index >= mockups.length - 1}
                aria-label="Next mockup"><FwdIcon /></button>
            </div>
          )}

          {/* ------------------------------------------- the filter overlay */}
          <div className={`mkg__sheet ${filterOpen ? 'is-open' : ''}`} aria-hidden={!filterOpen}>
            <div className="mkg__cats scroll">
              <button
                className={`mkg__cat ${category === null ? 'is-on' : ''}`}
                onClick={() => { setCategory(null); setFilterOpen(false) }}
                aria-pressed={category === null}
              >
                <span className="mkg__caticon"><RoomCategoryIcon name="all" /></span>
                <span className="mkg__catname">All categories</span>
                <span className="mkg__catn">{all.length}</span>
              </button>
              {categories.map((c) => (
                <button
                  key={c}
                  className={`mkg__cat ${category === c ? 'is-on' : ''}`}
                  onClick={() => { setCategory(category === c ? null : c); setFilterOpen(false) }}
                  aria-pressed={category === c}
                >
                  <span className="mkg__caticon"><RoomCategoryIcon name={c} /></span>
                  <span className="mkg__catname">{c}</span>
                  <span className="mkg__catn">{all.filter((r) => r.category === c).length}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/*
  The mockup picture, full screen.

  A landscape picture fills the screen. An upright one — a bathroom wall is
  often shot that way — would lose most of itself to that crop, so it is shown
  WHOLE, over a blurred copy of itself that fills the frame instead of black
  bars. Which is which is only known once the picture has loaded.
*/
function MockupPicture({ room }: { room: Room }) {
  const [upright, setUpright] = useState(false)
  /* The picture's own proportions: the oak frame is drawn to fit them, so
     nothing of the mockup is cut off (see the light-mode section of the CSS). */
  const [ratio, setRatio] = useState(1.5)
  const src = assetUrl(room.renderKey!, 'full')
  return (
    <div className={`mkpic ${upright ? 'is-upright' : ''}`} style={{ ['--ar' as string]: ratio }}>
      <span className="mkpic__window">
        {upright && <img className="mkpic__fill" src={src} alt="" aria-hidden />}
        <img
          className="mkpic__img"
          src={src}
          alt={room.name}
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget
            const r = img.naturalWidth / Math.max(1, img.naturalHeight)
            setRatio(r)
            setUpright(r < 1.2)
          }}
        />
      </span>
      {/* The oak frame, in light mode only — CSS hides it on the dark stage. */}
      <img className="mkpic__frame" src={frameArt} alt="" aria-hidden draggable={false} />
    </div>
  )
}

const CG = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function BackIcon() { return <svg viewBox="0 0 24 24" {...CG}><path d="M15 5l-7 7 7 7" /></svg> }
function FwdIcon() { return <svg viewBox="0 0 24 24" {...CG}><path d="M9 5l7 7-7 7" /></svg> }
/* A framed picture — the flat mockup. */
function PhotoGlyph() { return <svg viewBox="0 0 24 24" {...CG}><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M3.5 16l5-4.5 4 3.5 3-2.5 5 4" /><circle cx="15.5" cy="9.5" r="1.4" /></svg> }
/* A globe with its horizon — looking all the way round. */
function SphereGlyph() { return <svg viewBox="0 0 24 24" {...CG}><circle cx="12" cy="12" r="8.5" /><ellipse cx="12" cy="12" rx="8.5" ry="3.2" /><path d="M12 3.5c2.6 2.3 2.6 14.7 0 17" /></svg> }
/* Stacked planes — how many mockups are in the set behind this one. */
function LayersGlyph() { return <svg viewBox="0 0 24 24" {...CG}><path d="M12 3.2l8.5 4.3-8.5 4.3-8.5-4.3z" /><path d="M3.5 12l8.5 4.3 8.5-4.3" /><path d="M3.5 16.4l8.5 4.3 8.5-4.3" /></svg> }
function PersonGlyph() { return <svg viewBox="0 0 24 24" {...CG}><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" /></svg> }
/* A funnel says "narrow this down" without needing to be learned. */
function FilterGlyph() { return <svg viewBox="0 0 24 24" {...CG}><path d="M3.5 6h17l-6.5 7.5V20l-4-2v-4.5z" /></svg> }
function SearchGlyph() { return <svg viewBox="0 0 24 24" {...CG}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function InfoGlyph() { return <svg viewBox="0 0 24 24" {...CG}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.2" /><circle cx="12" cy="7.8" r=".6" fill="currentColor" /></svg> }
function CloseGlyph() { return <svg viewBox="0 0 24 24" {...CG}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg> }
