import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { repository, getCatalogueVersion } from '../data/repository'
import { useAuthStore } from '../store/useAuthStore'
import { useShareStore } from '../store/useShareStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { BoardBuilder, type BoardMode } from '../components/tt/BoardBuilder'
import { CardDeck } from '../components/tt/CardDeck'
import { MiniTray } from '../components/tt/MiniTray'
import moodboardsArt from '../assets/tt/moodboards.webp'
import freestyleArt from '../assets/tt/freestyle.webp'
import ivaArt from '../assets/tt/iva.webp'
import renderedArt from '../assets/tt/rendered.webp'
import { boardSection, boardTiles, listRendered } from '../data/ttMoodboards'
import type { Design, Render } from '../data/types'
import './TTMoodboards.css'

/*
  TT MOODBOARDS — what was Decode Corner.

    Moodboards        boards the showroom's admins make and save; anyone can
                      open and share one. Their mockups go to TTMockup.
    Free Style        anyone builds a board and has the AI show it as a room;
                      kept mockups go to Rendered Mockups.
    Try IVA Custom    Free Style on a photo of the client's own room.
    Rendered Mockups  every mockup kept from the two above.

  The three builders are one component (components/tt/BoardBuilder) in three
  modes, so a board behaves the same wherever it is made.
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
            line: 'Build a board and let the AI show it as a finished room.',
            action: 'Make your own',
            onOpen: () => navigate('/deco/freestyle'),
          },
          {
            key: 'iva', tone: 'clay', art: ivaArt, title: 'Try IVA Custom',
            line: "A photo of the client's own room — even one still being built — tiled with their board.",
            action: 'Upload a room',
            onOpen: () => navigate('/deco/iva'),
          },
          {
            key: 'rendered', tone: 'gold', art: renderedArt, title: 'Rendered Mockups',
            line: 'Every mockup kept from Free Style and Try IVA Custom.',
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
  const boards = useMemo(() => repository.seededMoodboards(), [version])

  return (
    <div className="ttm">
      <ModuleHeader title="MOODBOARDS" kicker="TT Moodboards" onBack={() => navigate('/deco')} backLabel="TT Moodboards" plain />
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
            <article key={b.id} className="ttm__board">
              <button className="ttm__boardopen" onClick={() => navigate(`/deco/moodboards/${b.id}`)} aria-label={`Open ${b.name}`}>
                <span className="ttm__boardtray"><MiniTray design={b} /></span>
                <span className="ttm__boardtext">
                  <strong>{b.name}</strong>
                  <em>{ids.length} tile{ids.length === 1 ? '' : 's'}</em>
                </span>
              </button>
              <button className="ttm__share" onClick={() => void shareNow([boardSection(b.name, ids, b.id, b.items)], b.name)}
                disabled={ids.length === 0} aria-label={`Share ${b.name}`}>
                <ShareGlyph /> Share
              </button>
            </article>
          )
        })}
        {boards.length === 0 && !isAdmin && (
          <p className="ttm__none">No moodboards yet — the showroom's admins make them here.</p>
        )}
      </div>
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
  return <Studio mode="moodboard" board={board} title={board ? board.name.toUpperCase() : 'NEW MOODBOARD'} />
}

export function FreeStyleStudio() {
  /* ?tile= arrives from the portfolio's "Wanna try AI?". */
  const [params] = useSearchParams()
  const first = params.get('tile')
  const initialTiles = first && repository.getProduct(first) ? [first] : undefined
  return <Studio mode="freestyle" title="FREE STYLE" initialTiles={initialTiles} />
}

export function IvaStudio() {
  return <Studio mode="iva" title="TRY IVA CUSTOM" />
}

function ShareGlyph() { return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
