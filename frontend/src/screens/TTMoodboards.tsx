import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../data/repository'
import { useAuthStore } from '../store/useAuthStore'
import { useShareStore } from '../store/useShareStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { BoardBuilder, type BoardMode } from '../components/tt/BoardBuilder'
import { CardDeck } from '../components/tt/CardDeck'
import { MiniTray } from '../components/tt/MiniTray'
import { MultiBoardShare, MAX_BOARDS_PER_SHARE } from '../components/tt/MultiBoardShare'
import moodboardsArt from '../assets/tt/moodboards.webp'
import freestyleArt from '../assets/tt/freestyle.webp'
import renderedArt from '../assets/tt/rendered.webp'
import { boardSection, boardTiles, getDesign, listRendered, moodboardCode, numberedName } from '../data/ttMoodboards'
import type { Design, Render } from '../data/types'
import './TTMoodboards.css'

/*
  TT MOODBOARDS — what was Decode Corner.

    Moodboards        boards the showroom's admins make and save; anyone can
                      open and share one. Their mockups go to TTMockup.
    Free Style        anyone builds a board and has the AI show it as a room —
                      one it imagines, or a photo of the client's own room.
                      Kept mockups go to Rendered Mockups.
    Rendered Mockups  every mockup kept from Free Style, each one still
                      carrying the board it was made from.

  WHAT WAS "TRY IVA CUSTOM" IS NOW THE ROOM PHOTO INSIDE FREE STYLE. The two
  cards did the same thing — build a board, ask the AI for a room — and having
  them apart meant choosing a door before knowing whether a photo existed. The
  photo is an option on the way, not a different room of the app.

  Both builders are one component (components/tt/BoardBuilder) in two modes,
  so a board behaves the same wherever it is made.
*/

/* ================================================================ home */

export function TTMoodboardsHome() {
  const navigate = useNavigate()
  const version = getCatalogueVersion()
  const boards = useMemo(() => repository.seededMoodboards(), [version])
  const [rendered, setRendered] = useState<Render[] | null>(null)
  useEffect(() => { void listRendered().then((r) => setRendered(r.ok ? r.data : [])) }, [])

  /*
    Four paper cards, fanned. The landing is only doors, so the standing
    Favourites / Share / Present buttons are left off the header here.
  */
  return (
    <div className="ttm ttm--deck">
      <ModuleHeader title="TT MOODBOARDS" kicker="Boards, mockups and the client's own room"
        onBack={() => navigate('/')} backLabel="Home" plain />
      <CardDeck
        label="TT Moodboards"
        start={1}
        cards={[
          {
            key: 'moodboards', tone: 'sage', art: moodboardsArt, title: 'Moodboards',
            line: 'Boards made by the showroom. Open one, see every tile, share it as a PDF.',
            action: `${boards.length} board${boards.length === 1 ? '' : 's'}`,
            onOpen: () => navigate('/deco/moodboards'),
          },
          {
            key: 'freestyle', tone: 'walnut', art: freestyleArt, title: 'Free Style',
            line: "Build a board and let the AI show it as a finished room — one it imagines, or a photo of the client's own.",
            action: 'Make your own',
            onOpen: () => navigate('/deco/freestyle'),
          },
          {
            key: 'rendered', tone: 'gold', art: renderedArt, title: 'Rendered Mockups',
            line: 'Every mockup kept from Free Style, with the board behind each one.',
            action: rendered === null || rendered.length === 0
              ? 'See kept mockups'
              : `${rendered.length} mockup${rendered.length === 1 ? '' : 's'}`,
            onOpen: () => navigate('/deco/rendered'),
          },
        ]}
      />
    </div>
  )
}

/* =========================================================== moodboards */

export function MoodboardsList() {
  const navigate = useNavigate()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const shareNow = useShareStore((s) => s.shareNow)
  const version = getCatalogueVersion()
  const all = useMemo(() => repository.seededMoodboards(), [version])
  const [query, setQuery] = useState('')
  /* SELECT MODE: tick several boards and share them as one PDF. */
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [sharing, setSharing] = useState(false)
  const [capNote, setCapNote] = useState(false)

  /*
    SEARCHING A BOARD BY WHAT IS ON IT.

    Boards are found by name, but far more often somebody is holding a tile and
    wants to know which boards already use it — so every board is matched on
    the names and codes of its own tiles too. Typing "Bruma" finds Bruma Beige
    and every board that tile stands on.
  */
  const boards = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return all
    return all.filter((b) => {
      if (b.name.toLowerCase().includes(q)) return true
      /* "MB-7", "mb-007" or just "7" finds board MB-007. */
      if (b.number && (moodboardCode(b.number).toLowerCase().includes(q) || q.replace(/^(tt-?)?mb-?0*/, '') === String(b.number))) return true
      return boardTiles(b).some((id) => {
        const t = repository.getProduct(id)
        return Boolean(t && (t.name + ' ' + t.code).toLowerCase().includes(q))
      })
    })
  }, [all, query, version])

  const pickedBoards = useMemo(
    () => picked.map((id) => all.find((b) => b.id === id)).filter((b): b is Design => Boolean(b)),
    [picked, all],
  )
  const shareable = boards.filter((b) => boardTiles(b).length > 0)
  function togglePick(id: string) {
    setCapNote(false)
    setPicked((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id)
      if (cur.length >= MAX_BOARDS_PER_SHARE) { setCapNote(true); return cur }
      return [...cur, id]
    })
  }
  function selectShown() {
    setCapNote(shareable.length > MAX_BOARDS_PER_SHARE)
    setPicked((cur) => [...new Set([...cur, ...shareable.map((b) => b.id)])].slice(0, MAX_BOARDS_PER_SHARE))
  }
  function leavePicking() { setPicking(false); setPicked([]); setCapNote(false) }

  return (
    <div className="ttm">
      <ModuleHeader title="MOODBOARDS" kicker="TT Moodboards" onBack={() => navigate('/deco')} backLabel="TT Moodboards" plain />
      <label className="ttm__search">
        <SearchGlyph />
        <input
          name="moodboard-search"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search boards by name or number, or a tile on one…"
          aria-label="Search moodboards by name or by a tile on them"
        />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
      </label>
      <div className="ttm__pickrow">
        <button type="button" className={`ttm__pick ${picking ? 'is-on' : ''}`} aria-pressed={picking}
          onClick={() => (picking ? leavePicking() : setPicking(true))}>
          {picking ? 'Done selecting' : 'Select boards to share'}
        </button>
        {picking && <span className="ttm__pickhint">Tick as many boards as you need, then share them in one PDF.</span>}
      </div>
      <div className="ttm__boards">
        {isAdmin && (
          <button className="ttm__new" onClick={() => navigate('/deco/moodboards/new')}>
            <b aria-hidden>+</b>
            <strong>Create moodboard</strong>
            <em>Pick tiles, save, then make its mockups</em>
          </button>
        )}
        {boards.map((b) => {
          const ids = boardTiles(b)
          return (
            <article key={b.id} className={`ttm__board ${picked.includes(b.id) ? 'is-picked' : ''}`}>
              <button className="ttm__boardopen"
                onClick={() => (picking ? (ids.length > 0 && togglePick(b.id)) : navigate(`/deco/moodboards/${b.id}`))}
                aria-label={picking ? `${picked.includes(b.id) ? 'Deselect' : 'Select'} ${b.name}` : `Open ${b.name}`}
                aria-pressed={picking ? picked.includes(b.id) : undefined}>
                {picking && <span className="ttm__check" aria-hidden>{picked.includes(b.id) ? '✓' : ''}</span>}
                <span className="ttm__boardtray"><MiniTray design={b} /></span>
                <span className="ttm__boardtext">
                  {b.number ? <b className="ttm__boardno">{moodboardCode(b.number)}</b> : null}
                  {b.name !== moodboardCode(b.number) && <strong>{b.name}</strong>}
                  <em>{ids.length} tile{ids.length === 1 ? '' : 's'}</em>
                </span>
              </button>
              {!picking && (
                <button className="ttm__share" onClick={() => void shareNow([boardSection(numberedName(b), ids, b.id, b.items)], numberedName(b))}
                  disabled={ids.length === 0} aria-label={`Share ${b.name}`}>
                  <ShareGlyph /> Share
                </button>
              )}
            </article>
          )
        })}
        {boards.length === 0 && query && (
          <p className="ttm__none">
            No board is named “{query}”, and no board uses a tile by that name.{' '}
            <button className="ttm__inline" onClick={() => setQuery('')}>Show every board</button>
          </p>
        )}
        {all.length === 0 && !query && !isAdmin && (
          <p className="ttm__none">No moodboards yet — the showroom's admins make them here.</p>
        )}
      </div>
      {picking && (
        <div className="ttm__pickbar" role="region" aria-label="Selected moodboards">
          <span>
            <b>{picked.length}</b> board{picked.length === 1 ? '' : 's'} selected
            {capNote && <em> · up to {MAX_BOARDS_PER_SHARE} boards in one PDF</em>}
          </span>
          <button type="button" className="ttm__pickbtn" onClick={selectShown} disabled={shareable.length === 0}>Select all shown</button>
          <button type="button" className="ttm__pickbtn" onClick={() => { setPicked([]); setCapNote(false) }} disabled={picked.length === 0}>Clear</button>
          <button type="button" className="ttm__pickgo" onClick={() => setSharing(true)} disabled={picked.length === 0}>
            <ShareGlyph /> Share {picked.length || ''} board{picked.length === 1 ? '' : 's'}
          </button>
        </div>
      )}
      {sharing && (
        <MultiBoardShare boards={pickedBoards}
          onRemove={(id) => setPicked((cur) => cur.filter((x) => x !== id))}
          onClose={() => setSharing(false)}
          onShared={() => { setSharing(false); leavePicking() }} />
      )}
    </div>
  )
}

/* ================================================== the three builders */

function Studio({ mode, board, title, initialTiles }: {
  mode: BoardMode; board?: Design | null; title: string; initialTiles?: string[]
}) {
  const navigate = useNavigate()
  const back = mode === 'moodboard' ? '/deco/moodboards' : '/deco'
  /* The builder draws its own header: its actions (save, mockups, share) live there. */
  return (
    <div className="ttm ttm--studio">
      <BoardBuilder mode={mode} board={board} initialTiles={initialTiles} title={title}
        onBack={() => navigate(back)} backLabel={mode === 'moodboard' ? 'Moodboards' : 'TT Moodboards'} />
    </div>
  )
}

export function MoodboardStudio() {
  const { id } = useParams()
  const navigate = useNavigate()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  /* 'unknown' while the session is still being restored: bouncing then would
     throw an admin who opened this address directly back to the list. */
  const authKnown = useAuthStore((s) => s.status !== 'unknown')
  const version = getCatalogueVersion()
  const board = useMemo(
    () => (id && id !== 'new' ? repository.seededMoodboards().find((b) => b.id === id) ?? null : null),
    [id, version],
  )

  /* Only admins start a board; anyone else asking for /new goes to the list. */
  useEffect(() => {
    if (authKnown && id === 'new' && !isAdmin) navigate('/deco/moodboards', { replace: true })
  }, [authKnown, id, isAdmin, navigate])

  if (id && id !== 'new' && !board) {
    return (
      <div className="ttm">
        <ModuleHeader title="MOODBOARD" kicker="TT Moodboards" onBack={() => navigate('/deco/moodboards')} backLabel="Moodboards" plain />
        <p className="ttm__none">That moodboard is gone. <button className="ttm__inline" onClick={() => navigate('/deco/moodboards')}>See all moodboards</button></p>
      </div>
    )
  }
  /* /new and /:id are one route, so a first save — which moves the address from
     /new to the board's id — keeps the builder and everything on it. */
  return <Studio mode="moodboard" board={board} title={board ? numberedName(board).toUpperCase() : 'NEW MOODBOARD'} />
}

export function FreeStyleStudio() {
  /*
    ?tile=  arrives from the portfolio's "Wanna try AI?".
    ?board= arrives from Rendered Mockups — the board that made a mockup,
            reopened so it can be changed and the mockup made again. It is a
            'freestyle' design rather than a Moodboard, so it is not in the
            catalogue and has to be fetched.
  */
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const first = params.get('tile')
  const boardId = params.get('board')
  const initialTiles = first && repository.getProduct(first) ? [first] : undefined

  const [board, setBoard] = useState<Design | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'gone'>(boardId ? 'loading' : 'idle')
  useEffect(() => {
    if (!boardId) { setBoard(null); setState('idle'); return }
    let live = true
    setState('loading')
    void getDesign(boardId).then((r) => {
      if (!live) return
      if (r.ok) { setBoard(r.data); setState('idle') } else setState('gone')
    })
    return () => { live = false }
  }, [boardId])

  if (state === 'loading') {
    return <div className="ttm"><p className="ttm__none">Opening that board…</p></div>
  }
  if (state === 'gone') {
    return (
      <div className="ttm">
        <ModuleHeader title="FREE STYLE" kicker="TT Moodboards" onBack={() => navigate('/deco/rendered')} backLabel="Rendered Mockups" plain />
        <p className="ttm__none">That board is gone — the mockup it made is still in Rendered Mockups.</p>
      </div>
    )
  }
  /* key: a different board must build a fresh tray, not reuse the last one's. */
  return <Studio key={boardId ?? 'new'} mode="freestyle" board={board} title={board ? board.name.toUpperCase() : 'FREE STYLE'} initialTiles={initialTiles} />
}

function SearchGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function ShareGlyph() { return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
