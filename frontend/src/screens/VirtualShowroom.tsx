import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ModuleHeader } from '../components/ModuleHeader'
import heroImg from '../assets/showroom/showroom-hero.webp'
import zoneLobby from '../assets/showroom/zone-lobby.webp'
import zoneGallery from '../assets/showroom/zone-gallery.webp'
import zoneLiving from '../assets/showroom/zone-living-wing.webp'
import zoneKitchen from '../assets/showroom/zone-kitchen-wing.webp'
import zoneBedroom from '../assets/showroom/zone-bedroom-wing.webp'
import { useUiStore } from '../store/useUiStore'
import { useAuthStore } from '../store/useAuthStore'
import { useToastStore } from '../store/useToastStore'
import { askReason } from '../components/ReasonPrompt'
import { assetUrl } from '../components/TileImage'
import type { ViewerApi, ViewerStatus } from '../components/ShowroomViewer'
import {
  ALL_SPACES, SHOWROOM_HALL, SHOWROOM_ROOMS, STUDIO_PREFIX, showroomRoom, viewpoint, viewpointsIn, type ShowroomRoom,
} from '../data/showroom'
import { useStudioRooms, studioSpaceId, type StudioRoom } from '../data/studioRooms'
import './VirtualShowroom.css'

/*
  TT VIRTUAL SHOWROOM — step inside a finished home and look around.

    /virtual-showroom                the overview: four rooms, and the way in
    /virtual-showroom/:room?v=<id>   standing in a room, at a place in it
                                     (&tour=1 while on the quick tour)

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

/*
  THE QUICK TOUR: the showroom floor and every room, in walking order, a few
  seconds at each once its panorama is up. It rides on the address (?tour=1),
  so any move of your own — an arrow, a chip, the room bar, a drag — simply
  takes over from it.
*/
const TOUR = [
  'showroom-lobby', 'showroom-gallery', 'showroom-living-wing', 'living',
  'showroom-kitchen-wing', 'kitchen', 'bathroom', 'showroom-bedroom-wing', 'bedroom',
]
const TOUR_HOLD = 7000

export function VirtualShowroom() {
  const { room } = useParams()
  return room ? <ShowroomRoomView roomId={room} /> : <ShowroomOverview />
}

/* -------------------------------------------------------------- overview */

/*
  The five parts of the showroom floor, each with a picture cut from its own
  panorama (backend/scripts/pano-view.py) and the glyph from its signage.
*/
const ZONES: Record<string, { card: string; Icon: ComponentType }> = {
  'showroom-lobby': { card: zoneLobby, Icon: PersonGlyph },
  'showroom-gallery': { card: zoneGallery, Icon: TilesGlyph },
  'showroom-living-wing': { card: zoneLiving, Icon: SofaGlyph },
  'showroom-kitchen-wing': { card: zoneKitchen, Icon: BathGlyph },
  'showroom-bedroom-wing': { card: zoneBedroom, Icon: BedGlyph },
}

function ShowroomOverview() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const enter = (r: ShowroomRoom) => navigate(`${BASE}/${r.id}`)
  /* The way in is the showroom's own front door; the rooms are inside it. */
  const hero = SHOWROOM_HALL

  /* Rooms made in the studio, by category. */
  const studio = useStudioRooms((s) => s.rooms)
  const loadStudio = useStudioRooms((s) => s.load)
  useEffect(() => { void loadStudio() }, [loadStudio])
  const categories = [...new Set(studio.map((r) => r.category))].sort((a, b) => a.localeCompare(b))
  const [tab, setTab] = useState<string>('All')
  const shownStudio = tab === 'All' ? studio : studio.filter((r) => r.category === tab)

  return (
    <div className="vsr vsr--overview">
      <div className="vsr__scroll scroll">
        <section className="vsr__hero">
          <img className="vsr__heroimg" src={heroImg} alt="" aria-hidden />

          {!presentMode && (
            <header className="vsr__head">
              <button className="vsr__home" onClick={() => navigate('/')}>
                <ArrowLeft /> Home
              </button>
              <div className="vsr__headtitles">
                <h1>TT Virtual <span>Showroom</span></h1>
                <p>A showroom and {SHOWROOM_ROOMS.length} rooms · 360° · look around and walk through</p>
              </div>
            </header>
          )}

          <div className="vsr__herotext">
            <span className="vsr__kicker">TT Virtual Showroom</span>
            <h2>Step inside<br /> <em>inspiring</em> interiors.</h2>
            <p className="vsr__lead">Explore beautiful rooms and discover how tiles transform a space.</p>
            <p className="vsr__heroline">Walk in at reception, browse the Tiles Collection, and stroll the Living, Kitchen &amp; Bath and Bedroom wings — then step into any room.</p>
            <div className="vsr__heroacts">
              <button className="vsr__enter" onClick={() => enter(hero)}>
                Enter Showroom <ArrowRight />
              </button>
              <button className="vsr__tour" onClick={() => navigate(`${BASE}/${hero.id}?v=${TOUR[0]}&tour=1`)}>
                <span className="vsr__play"><PlayGlyph /></span> Take a quick tour
              </button>
            </div>
          </div>
        </section>

        {/* Every part of the showroom floor, one tap away. */}
        <section className="vsr__inside">
          <div className="vsr__insidehead">
            <h2 className="vsr__title">Inside the showroom</h2>
            <span className="vsr__choose">Choose a section to explore</span>
          </div>
          <div className="vsr__zones">
            {viewpointsIn('showroom').map((z) => {
              const meta = ZONES[z.id]
              const Icon = meta?.Icon ?? PersonGlyph
              return (
                <button key={z.id} className="vsr__zone" onClick={() => navigate(`${BASE}/showroom?v=${z.id}`)}
                  aria-label={`Go to ${z.name}`}>
                  <span className="vsr__zoneimg"><img src={meta?.card ?? hero.card} alt="" loading="lazy" /></span>
                  <span className="vsr__zoneicon"><Icon /></span>
                  <span className="vsr__zonebody">
                    <strong>{z.name}</strong>
                    <span className="vsr__zonego"><ArrowRight /></span>
                  </span>
                </button>
              )
            })}
          </div>

          {studio.length > 0 && (
            <section className="vsr__studio" aria-label="Rooms from the studio">
              <div className="vsr__insidehead vsr__insidehead--studio">
                <h2 className="vsr__title vsr__title--rooms">Rooms from the studio</h2>
                <span className="vsr__choose">Made from moodboards · walk round in 360°</span>
              </div>
              {categories.length > 1 && (
                <div className="vsr__tabs" role="tablist" aria-label="Room categories">
                  {['All', ...categories].map((c) => (
                    <button key={c} role="tab" aria-selected={tab === c} className={tab === c ? 'is-on' : ''}
                      onClick={() => setTab(c)}>
                      {c} <em>{c === 'All' ? studio.length : studio.filter((r) => r.category === c).length}</em>
                    </button>
                  ))}
                </div>
              )}
              <div className="vsr__studiogrid">
                {shownStudio.map((r) => <StudioCard key={r.id} room={r} onOpen={() => navigate(`${BASE}/${studioSpaceId(r.id)}`)} />)}
              </div>
            </section>
          )}

          <h2 className="vsr__title vsr__title--rooms">Or go straight to a room</h2>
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
        </section>
      </div>
    </div>
  )
}

/*
  A ROOM FROM THE STUDIO, on the overview: its picture, its category, and
  where its 360° has got to. Only a ready one opens; a failed one can be tried
  again by whoever added it, or an Admin.
*/
function StudioCard({ room, onOpen }: { room: StudioRoom; onOpen: () => void }) {
  const me = useAuthStore((s) => s.user)
  const retry = useStudioRooms((s) => s.retry)
  const push = useToastStore((s) => s.push)
  const mine = me?.role === 'admin' || room.createdBy === me?.id
  const ready = room.status === 'ready'
  return (
    <article className={`vsr__scard is-${room.status}`}>
      <button className="vsr__scardopen" onClick={onOpen} disabled={!ready}
        aria-label={ready ? `Walk round ${room.name} in 360°` : `${room.name} — its 360° view is not ready`}>
        <span className="vsr__zoneimg"><img src={assetUrl(room.imageKey, 'card')} alt="" loading="lazy" /></span>
        <span className="vsr__scardstate">
          {ready ? <>360°</> : room.status === 'generating' ? <><i className="vsr__spin" aria-hidden /> Making the 360° view…</> : <>360° not made</>}
        </span>
        <span className="vsr__scardbody">
          <em>{room.category}</em>
          <strong>{room.name}</strong>
        </span>
      </button>
      {room.status === 'failed' && (
        <div className="vsr__scardfail">
          <p>{room.error ?? 'The 360° view could not be made.'}</p>
          {mine && (
            <button onClick={async () => { const err = await retry(room.id); push(err ?? 'Making the 360° view again') }}>
              Try again
            </button>
          )}
        </div>
      )}
    </article>
  )
}

/* ---------------------------------------------------------------- a room */

function ShowroomRoomView({ roomId }: { roomId: string }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const presentMode = useUiStore((s) => s.presentMode)
  /* A room from the studio is known only once the list has loaded. */
  const isStudio = roomId.startsWith(STUDIO_PREFIX)
  const studioLoaded = useStudioRooms((s) => s.loaded)
  const studioRooms = useStudioRooms((s) => s.rooms)
  const loadStudio = useStudioRooms((s) => s.load)
  const removeStudio = useStudioRooms((s) => s.remove)
  const retryStudio = useStudioRooms((s) => s.retry)
  useEffect(() => { if (isStudio && !studioLoaded) void loadStudio() }, [isStudio, studioLoaded, loadStudio])
  const studio = isStudio ? studioRooms.find((r) => studioSpaceId(r.id) === roomId) ?? null : null
  const me = useAuthStore((s) => s.user)
  const push = useToastStore((s) => s.push)
  const [photo, setPhoto] = useState(false)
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

  /* The quick tour: move on once the place is up and has been seen a while. */
  const touring = params.get('tour') === '1'
  const stop = TOUR.indexOf(viewId ?? '')
  const endTour = useCallback(() => {
    if (!touring) return
    const next = new URLSearchParams(params)
    next.delete('tour')
    setParams(next, { replace: true })
  }, [touring, params, setParams])
  useEffect(() => {
    if (!touring || arrived !== viewId || status.progress !== null || status.error) return
    const t = window.setTimeout(() => {
      const to = viewpoint(TOUR[stop + 1])
      if (!to) { endTour(); return }
      navigate(`${BASE}/${to.room}?v=${to.id}&tour=1`, { replace: true })
    }, TOUR_HOLD)
    return () => window.clearTimeout(t)
  }, [touring, arrived, viewId, stop, status.progress, status.error, navigate, endTour])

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

  if (isStudio && !studioLoaded) {
    return (
      <div className="vsr">
        <ModuleHeader title="TT Virtual Showroom" onBack={() => navigate(BASE)} backLabel="Showroom" plain />
        <div className="vsr__missing"><strong>Opening the room…</strong></div>
      </div>
    )
  }

  if (!room || !viewId) {
    return (
      <div className="vsr">
        <ModuleHeader title="TT Virtual Showroom" onBack={() => navigate(BASE)} backLabel="Showroom" plain />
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
      <div className="vsr__stage" ref={stage} onPointerDown={touring ? endTour : undefined}>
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

        {studio && photo && (
          <div className="vsr__photo">
            <img src={assetUrl(studio.imageKey, 'full')} alt={studio.name} />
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
            {studio && <em>{studio.category}</em>}
          </div>
          {/* A studio room: the picture it was made from, the same room flat. */}
          {studio && (
            <button className={`vsr__chip ${photo ? 'is-on' : ''}`} onClick={() => setPhoto((v) => !v)}
              aria-pressed={photo}>
              {photo ? '360° view' : 'Photo'}
            </button>
          )}
          {touring && stop >= 0 && (
            <button className="vsr__chip vsr__touring" onClick={endTour} aria-label="Stop the quick tour">
              <span className="vsr__tourdot" aria-hidden /> Quick tour · {stop + 1} of {TOUR.length}
              <span className="vsr__tourstop">Stop</span>
            </button>
          )}
          <span className="vsr__grow" />
          {studio && (me?.role === 'admin' || studio.createdBy === me?.id) && (
            <button className="vsr__chip" onClick={async () => {
              const err = await retryStudio(studio.id)
              if (err) { push(err); return }
              push('Remaking the 360° view — it stays in the showroom when it is done')
              navigate(BASE)
            }}>Remake 360°</button>
          )}
          {studio && (me?.role === 'admin' || studio.createdBy === me?.id) && (
            <button className="vsr__chip" onClick={async () => {
              const reason = await askReason({
                verb: 'remove', what: `${studio.name} from the showroom`, confirm: 'Remove room', danger: true,
                quick: ['Not good enough', 'Made by mistake', 'Client did not want it'],
                detail: 'Its picture and 360° view are deleted. The mockup it came from is kept.',
              })
              if (!reason) return
              const err = await removeStudio(studio.id, reason)
              if (err) { push(err); return }
              push('Removed from the showroom')
              navigate(BASE)
            }}>Remove</button>
          )}
          {canFull && (
            <button className="vsr__round" onClick={toggleFull} aria-label={full ? 'Leave fullscreen' : 'Fullscreen'}>
              {full ? <ShrinkGlyph /> : <ExpandGlyph />}
            </button>
          )}
        </div>

        {hint && !touring && !first && !status.error && (
          <button className="vsr__hint" onClick={() => setHint(false)}>
            <DragGlyph /> {studio ? 'Drag to look around the room' : 'Drag to look around · tap an arrow on the floor to move'}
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
function PlayGlyph() { return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg> }
function PersonGlyph() { return <svg viewBox="0 0 24 24" width="24" height="24" {...G}><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.8-3.8 3.6-5.6 7-5.6s6.2 1.8 7 5.6" /></svg> }
function TilesGlyph() { return <svg viewBox="0 0 24 24" width="24" height="24" {...G}><rect x="4" y="4" width="16" height="16" rx="1.5" /><path d="M12 4v16M4 12h16" /></svg> }
function SofaGlyph() { return <svg viewBox="0 0 24 24" width="24" height="24" {...G}><path d="M5 11V8.5A2.5 2.5 0 0 1 7.5 6h9A2.5 2.5 0 0 1 19 8.5V11" /><path d="M3 12.5a1.5 1.5 0 0 1 3 0V14h12v-1.5a1.5 1.5 0 0 1 3 0V18H3z" /><path d="M5 18v1.5M19 18v1.5" /></svg> }
function BathGlyph() { return <svg viewBox="0 0 24 24" width="24" height="24" {...G}><path d="M3 12h18v2a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z" /><path d="M6 12V6.5A2.5 2.5 0 0 1 10.6 5" /><path d="M7 19l-1 1.5M17 19l1 1.5" /></svg> }
function BedGlyph() { return <svg viewBox="0 0 24 24" width="24" height="24" {...G}><path d="M3 18V7M3 14h18v4M21 14v-2.5A2.5 2.5 0 0 0 18.5 9H11v5" /><circle cx="7" cy="11" r="1.8" /></svg> }
function DragGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...G}>
      <path d="M8 12h8M5 12l3-3M5 12l3 3M19 12l-3-3M19 12l-3 3" />
    </svg>
  )
}
