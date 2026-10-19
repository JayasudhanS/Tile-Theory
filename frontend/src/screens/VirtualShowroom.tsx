import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ModuleHeader } from '../components/ModuleHeader'
import { useUiStore } from '../store/useUiStore'
import type { ViewerApi, ViewerStatus } from '../components/ShowroomViewer'
import {
  ALL_SPACES, SHOWROOM_HALL, SHOWROOM_ROOMS, showroomRoom, viewpoint, viewpointsIn, type ShowroomRoom,
} from '../data/showroom'
import './VirtualShowroom.css'

/*
  TT VIRTUAL SHOWROOM — step inside a finished home and look around.

    /virtual-showroom                the overview: four rooms, and the way in
    /virtual-showroom/:room?v=<id>   standing in a room, at a place in it

  It is a place to LOOK. The rooms are finished interiors and stay exactly as
  they were designed: nothing in them can be picked, swapped, compared or
  edited, and none of the app's tile tools appear here.

  Moving around replaces the address rather than pushing it, so the browser's
  own Back always means "out of the showroom", never "one doorway back" — the
  arrows and the room bar are the way round the house.

  three.js arrives with the first room, not with the overview.
*/

const ShowroomViewer = lazy(() =>
  import('../components/ShowroomViewer').then((m) => ({ default: m.ShowroomViewer })),
)

const BASE = '/virtual-showroom'

export function VirtualShowroom() {
  const { room } = useParams()
  return room ? <ShowroomRoomView roomId={room} /> : <ShowroomOverview />
}

/* -------------------------------------------------------------- overview */

function ShowroomOverview() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const enter = (r: ShowroomRoom) => navigate(`${BASE}/${r.id}`)
  /* The way in is the showroom's own front door; the rooms are inside it. */
  const hero = SHOWROOM_HALL

  return (
    <div className="vsr">
      {!presentMode && (
        <ModuleHeader
          title="TT Virtual Showroom"
          kicker={`A showroom and ${SHOWROOM_ROOMS.length} rooms · 360° · look around and walk through`}
          onBack={() => navigate('/')}
          backLabel="Home"
        />
      )}

      <div className="vsr__scroll scroll">
        <section className="vsr__hero">
          <img className="vsr__heroimg" src={hero.card} alt="" aria-hidden />
          <div className="vsr__herotext">
            <span className="vsr__kicker">TT Virtual Showroom</span>
            <h1>Step inside inspiring interiors.</h1>
            <p>Explore beautiful rooms and discover how tiles transform a space.</p>
            <p className="vsr__heroline">Walk in at reception, browse the Tiles Collection, and stroll the Living, Kitchen & Bath and Bedroom wings — then step into any room.</p>
            <div className="vsr__heroacts">
              <button className="vsr__enter" onClick={() => enter(hero)}>
                Enter Showroom <ArrowRight />
              </button>
              <span className="vsr__how"><DragGlyph /> Drag to look around · follow the arrows to move</span>
            </div>
          </div>
        </section>

        {/* Every part of the showroom floor, one tap away. */}
        <h2 className="vsr__title">Inside the showroom</h2>
        <div className="vsr__zones">
          {viewpointsIn('showroom').map((z) => (
            <button key={z.id} className="vsr__zone" onClick={() => navigate(`${BASE}/showroom?v=${z.id}`)}>
              {z.name} <ArrowRight />
            </button>
          ))}
        </div>

        <h2 className="vsr__title">Or go straight to a room</h2>
        <div className="vsr__rooms">
          {SHOWROOM_ROOMS.map((r) => {
            const n = viewpointsIn(r.id).length
            return (
              <button key={r.id} className="vsr__room" onClick={() => enter(r)} aria-label={`Enter the ${r.name}`}>
                <span className="vsr__roomimg"><img src={r.card} alt="" loading="lazy" /></span>
                <span className="vsr__roombody">
                  <strong>{r.name}</strong>
                  <span>{r.line}</span>
                  <em>360° · {n} viewpoint{n === 1 ? '' : 's'} <ArrowRight /></em>
                </span>
              </button>
            )
          })}
        </div>

        <p className="vsr__note">
          Every room is a 360° photographic visualisation made for this showroom with Tile Theory's image AI.
          It shows how the tiles read in a finished space; sizes and finishes are illustrative.
        </p>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- a room */

function ShowroomRoomView({ roomId }: { roomId: string }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const presentMode = useUiStore((s) => s.presentMode)
  const room = showroomRoom(roomId)

  /* The place asked for, if it is really in this room; else the room's door. */
  const asked = viewpoint(params.get('v'))
  const viewId = asked && asked.room === room?.id ? asked.id : room?.entry ?? null

  const api = useRef<ViewerApi | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<ViewerStatus>({ progress: null, error: null })
  const [arrived, setArrived] = useState<string | null>(null)
  const [hint, setHint] = useState(true)
  const [full, setFull] = useState(false)
  /* Bumped to rebuild the viewer from nothing after the GPU lets go of it. */
  const [build, setBuild] = useState(0)

  const go = useCallback((to: string) => {
    const v = viewpoint(to)
    if (!v) return
    navigate(`${BASE}/${v.room}?v=${v.id}`, { replace: true })
  }, [navigate])

  /* The address follows the room you are actually standing in. */
  useEffect(() => {
    if (room && viewId && params.get('v') !== viewId) {
      const next = new URLSearchParams(params)
      next.set('v', viewId)
      setParams(next, { replace: true })
    }
  }, [room, viewId])  // eslint-disable-line react-hooks/exhaustive-deps

  /* The instruction goes once somebody has moved, or after a while. */
  useEffect(() => {
    if (!hint) return
    const t = window.setTimeout(() => setHint(false), 7000)
    return () => window.clearTimeout(t)
  }, [hint])

  /* Fullscreen on the room itself, where the browser allows it. */
  const canFull = typeof document !== 'undefined' && Boolean(
    document.fullscreenEnabled || (document as Document & { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled,
  )
  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement
      || (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement))
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('webkitfullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('webkitfullscreenchange', sync)
    }
  }, [])
  const toggleFull = () => {
    const el = stage.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
    const doc = document as Document & { webkitExitFullscreen?: () => void }
    if (full) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => {})
      else doc.webkitExitFullscreen?.()
    } else if (el) {
      if (el.requestFullscreen) void el.requestFullscreen().catch(() => {})
      else el.webkitRequestFullscreen?.()
    }
  }

  if (!room || !viewId) {
    return (
      <div className="vsr">
        <ModuleHeader title="TT Virtual Showroom" onBack={() => navigate(BASE)} backLabel="Showroom" />
        <div className="vsr__missing">
          <strong>That room is not in the showroom</strong>
          <p>The link may be from an older version. Every room that is here is on the overview.</p>
          <button className="vsr__enter" onClick={() => navigate(BASE)}>Back to the showroom</button>
        </div>
      </div>
    )
  }

  const here = viewpoint(arrived)
  /* The room ON SCREEN, which lags the address by one dissolve. */
  const shownRoom = showroomRoom(here?.room) ?? room
  const places = viewpointsIn(shownRoom.id)
  const first = arrived === null

  return (
    <div className={`vsr vsr--room ${presentMode ? 'is-present' : ''}`}>
      <div className="vsr__stage" ref={stage}>
        <Suspense fallback={null}>
          <ShowroomViewer
            key={build}
            viewId={viewId}
            onGo={(to) => { setHint(false); go(to) }}
            onReady={(a) => { api.current = a }}
            onStatus={setStatus}
            onArrive={setArrived}
          />
        </Suspense>

        {/* Arriving: the room's own picture, softened, until its panorama is up. */}
        {first && !status.error && (
          <div className="vsr__arrive" aria-live="polite">
            <img src={room.card} alt="" aria-hidden />
            <div>
              <span className="vsr__kicker">Opening</span>
              <strong>{room.name}</strong>
              <Progress value={status.progress} />
            </div>
          </div>
        )}

        {/* Walking somewhere that is still on its way. */}
        {!first && status.progress !== null && !status.error && (
          <div className="vsr__walking" role="status">
            <Progress value={status.progress} /> Loading the next view…
          </div>
        )}

        {status.error && (
          <div className="vsr__error" role="alert">
            <strong>
              {status.error.kind === 'webgl' ? 'This device cannot show the 360° rooms'
                : status.error.kind === 'lost' ? 'The room paused'
                : 'This view could not be loaded'}
            </strong>
            <p>{status.error.message}</p>
            <div className="vsr__erroracts">
              {status.error.kind === 'asset' && (
                <button className="vsr__enter" onClick={() => api.current?.retry()}>Try again</button>
              )}
              {status.error.kind === 'lost' && (
                <button className="vsr__enter" onClick={() => { setArrived(null); setBuild((n) => n + 1) }}>
                  Reload the room
                </button>
              )}
              <button className="vsr__ghost" onClick={() => navigate(BASE)}>Back to the overview</button>
            </div>
          </div>
        )}

        {/* ---- the chrome: small, at the edges, never over the middle ---- */}

        <div className="vsr__top">
          <button className="vsr__chip vsr__back" onClick={() => navigate(BASE)} aria-label="Back to the showroom overview">
            <ArrowLeft /> <span>Showroom</span>
          </button>
          <div className="vsr__where">
            <strong>{shownRoom.name}</strong>
            {places.length > 1 && here && <em>{here.name}</em>}
          </div>
          <span className="vsr__grow" />
          {canFull && (
            <button className="vsr__round" onClick={toggleFull} aria-label={full ? 'Leave fullscreen' : 'Fullscreen'}>
              {full ? <ShrinkGlyph /> : <ExpandGlyph />}
            </button>
          )}
        </div>

        {hint && !first && !status.error && (
          <button className="vsr__hint" onClick={() => setHint(false)}>
            <DragGlyph /> Drag to look around · tap an arrow on the floor to move
          </button>
        )}

        <div className="vsr__bottom">
          {/* Where you can stand in this room. */}
          {places.length > 1 ? (
            <div className="vsr__places" role="group" aria-label="Viewpoints in this room">
              {places.map((p) => (
                <button key={p.id} className={`vsr__place ${p.id === here?.id ? 'is-on' : ''}`}
                  onClick={() => go(p.id)} aria-current={p.id === here?.id ? 'true' : undefined}>
                  {p.name}
                </button>
              ))}
            </div>
          ) : <span />}

          {/* Every room, from anywhere in the house. */}
          <nav className="vsr__roombar" aria-label="Rooms">
            {ALL_SPACES.map((r) => (
              <button key={r.id} className={`vsr__roomtab ${r.id === room.id ? 'is-on' : ''}`}
                onClick={() => go(r.entry)} aria-current={r.id === room.id ? 'page' : undefined}>
                <img src={r.card} alt="" aria-hidden />
                <span>{r.name}</span>
              </button>
            ))}
          </nav>

          <div className="vsr__zoom" role="group" aria-label="Zoom">
            <button className="vsr__round" onClick={() => api.current?.zoom(0.8)} aria-label="Zoom in">+</button>
            <button className="vsr__round" onClick={() => api.current?.zoom(1.25)} aria-label="Zoom out">−</button>
          </div>
        </div>

        <span className="vsr__badge">360° visualisation</span>
      </div>
    </div>
  )
}

function Progress({ value }: { value: number | null }) {
  return (
    <span className={`vsr__bar ${value === null ? 'is-waiting' : ''}`} aria-hidden>
      <span style={{ transform: `scaleX(${value ?? 0.3})` }} />
    </span>
  )
}

const G = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function ArrowRight() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M5 12h14M13 6l6 6-6 6" /></svg> }
function ArrowLeft() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><path d="M15 5l-7 7 7 7" /></svg> }
function ExpandGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg> }
function ShrinkGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" {...G}><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg> }
function DragGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...G}>
      <path d="M8 12h8M5 12l3-3M5 12l3 3M19 12l-3-3M19 12l-3 3" />
    </svg>
  )
}
