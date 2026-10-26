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
import { useShareStore } from '../store/useShareStore'
import { askReason } from '../components/ReasonPrompt'
import { assetUrl } from '../components/TileImage'
import type { QueueSpot, ViewerApi, ViewerLook, ViewerStatus } from '../components/ShowroomViewer'
import { RoomDetails, RoomFinder } from '../components/ShowroomPanels'
import { roomQueue, useShowroomRooms, type RoomRecord } from '../data/showroomSearch'
import {
  ALL_SPACES, SHOWROOM_HALL, SHOWROOM_ROOMS, STUDIO_PREFIX, showroomRoom, viewpoint, viewpointsIn,
  wingById, wingFor, type ShowroomRoom, type Wing,
} from '../data/showroom'
import { useStudioRooms, studioSpaceId } from '../data/studioRooms'
import './VirtualShowroom.css'

/*
  TT VIRTUAL SHOWROOM — step inside a finished home and look around.

    /virtual-showroom                the overview: four rooms, and the way in
    /virtual-showroom/:room?v=<id>   standing in a room, at a place in it
                                     (&tour=1 while on the quick tour)
                                     (&from=<place>&fromLook=u,lat — where you
                                      came in from the showroom floor, to go
                                      back to; &look=u,lat — face this way on
                                      arriving)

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

/*
  WHERE THE ROOM QUEUE'S FLOOR ARROWS STAND: either side of the way you face
  on arriving (~25° each way, so both are in view at once even on a narrow
  screen), on the floor a step or two ahead — the band the house's own
  arrows use.
*/
const QUEUE_SPREAD = 0.07
const QUEUE_V = 0.65

/* A view as it travels in the address: "0.4231,-0.040". */
const fmtLook = (v: { u: number; lat: number }) => `${v.u.toFixed(4)},${v.lat.toFixed(3)}`
function parseLook(raw: string | null): { u: number; lat: number } | null {
  const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(raw ?? '')
  if (!m) return null
  const u = Number(m[1]), lat = Number(m[2])
  return Number.isFinite(u) && Number.isFinite(lat) ? { u: ((u % 1) + 1) % 1, lat: Math.max(-1.3, Math.min(1.3, lat)) } : null
}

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

  /* Every room in the showroom — built in, and made in the studio — read
     fresh each time the overview opens, so a room approved a moment ago is
     already here. */
  const loadStudio = useStudioRooms((s) => s.load)
  const retryStudio = useStudioRooms((s) => s.retry)
  useEffect(() => { void loadStudio() }, [loadStudio])
  const { records, loaded, error } = useShowroomRooms()
  const me = useAuthStore((s) => s.user)
  const push = useToastStore((s) => s.push)

  return (
    <div className={`vsr vsr--overview ${presentMode ? 'is-present' : ''}`}>
      {/* The header every studio wears, centred like the TT Moodboards deck:
          the name in capitals, the line under it in the studio's own hue. */}
      <ModuleHeader title="TT VIRTUAL SHOWROOM"
        kicker={`The showroom and ${records.filter((r) => r.status === 'ready').length || SHOWROOM_ROOMS.length} rooms in 360°`} plain />
      <div className="vsr__scroll scroll">
        {/*
          THE FRONT DOOR: the reception, framed and standing on the wall like
          every other picture in the app, with its words on an opaque cream
          panel beside it — never laid over the photograph.
        */}
        <section className="vsr__hero">
          <div className="vsr__herotext">
            <span className="vsr__kicker">Welcome to the showroom</span>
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
          <button className="vsr__heropic" onClick={() => enter(hero)} aria-label="Enter the showroom at reception">
            <img src={heroImg} alt="" aria-hidden />
            <span className="vsr__herobadge"><span aria-hidden>360°</span> Reception · walk in</span>
          </button>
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

          {/* Every room, searchable — opening one walks straight into its 360°. */}
          <section className="vsr__finder" aria-label="Rooms in the showroom">
            <div className="vsr__insidehead vsr__insidehead--studio">
              <h2 className="vsr__title vsr__title--rooms">Rooms in the showroom</h2>
              <span className="vsr__choose">Search by room, moodboard or tile</span>
            </div>
            <RoomFinder records={records} loaded={loaded} error={error}
              onOpen={(r) => navigate(`${BASE}/${r.spaceId}`)}
              onRetry={() => void loadStudio()}
              canRetryRoom={(r) => Boolean(r.studio && r.status === 'failed' && (me?.role === 'admin' || r.studio.createdBy === me?.id))}
              onRetryRoom={async (r) => { const err = await retryStudio(r.studio!.id); push(err ?? 'Making the 360° view again') }} />
          </section>

          <p className="vsr__note">
            Every room is a 360° photographic visualisation made for this showroom with Tile Theory's image AI.
            It shows how the tiles read in a finished space; sizes and finishes are illustrative.
          </p>
        </section>
      </div>
    </div>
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
  /* Read everywhere, not only in studio rooms: every room's queue — the
     built-in Kitchen's included — runs on into the rooms from this list. */
  useEffect(() => { if (!studioLoaded) void loadStudio() }, [studioLoaded, loadStudio])
  const { records, loaded: recordsLoaded, error: recordsError } = useShowroomRooms()
  /* Which drawer is open over the room: the finder (the Rooms button), or
     this room's details. The viewer stays mounted underneath, so closing it
     leaves you exactly where you were looking. */
  const [drawer, setDrawer] = useState<null | { kind: 'find'; wing: Wing | null } | { kind: 'details' }>(null)
  const studio = isStudio ? studioRooms.find((r) => studioSpaceId(r.id) === roomId) ?? null : null
  const me = useAuthStore((s) => s.user)
  const push = useToastStore((s) => s.push)
  const shareNow = useShareStore((s) => s.shareNow)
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

  /*
    WHERE YOU CAME IN FROM. Stepping off the showroom floor into a room — by
    an arrow, the room bar, the finder or search — remembers the place and the
    way you were facing, and carries them while you move round the room (or
    on through its doorways). "Back" returns you there, looking the same way,
    instead of to the first panorama.
  */
  const from = viewpoint(params.get('from'))
  const fromLook = params.get('fromLook')
  const lookParam = parseLook(params.get('look'))

  const originFor = useCallback((target: string): string => {
    const here = viewpoint(arrived ?? viewId)
    if (viewpoint(target)?.room === 'showroom') return ''
    if (here?.room === 'showroom') {
      const look = api.current?.getView()
      return `&from=${here.id}${look ? `&fromLook=${fmtLook(look)}` : ''}`
    }
    return from ? `&from=${from.id}${fromLook ? `&fromLook=${fromLook}` : ''}` : ''
  }, [arrived, viewId, from, fromLook])

  const go = useCallback((to: string) => {
    const v = viewpoint(to)
    if (!v) return
    navigate(`${BASE}/${v.room}?v=${v.id}${originFor(v.id)}`, { replace: true })
  }, [navigate, originFor])

  /* Into a room picked in the finder. */
  const enter = useCallback((r: RoomRecord) => {
    const target = showroomRoom(r.spaceId)
    if (!target) return
    setDrawer(null)
    navigate(`${BASE}/${target.id}?v=${target.entry}${originFor(target.entry)}`, { replace: true })
  }, [navigate, originFor])

  /*
    BACK: to where you came in, facing the way you were — or, for a room
    opened straight from the overview or search, to the wing it belongs in,
    looking down its aisle; or else to the overview.
  */
  const thisRecord = records.find((r) => r.spaceId === room?.id)
  const backTo = from ?? (thisRecord ? viewpoint(wingFor(thisRecord.category)?.id) : undefined)
  const goBack = () => {
    if (!backTo) { navigate(BASE); return }
    const look = from ? fromLook : '0.5000,-0.040'
    navigate(`${BASE}/${backTo.room}?v=${backTo.id}${look ? `&look=${look}` : ''}`, { replace: true })
  }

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

  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer])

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

  /*
    THE ROOM QUEUE: the rooms of this room's own category, in showroom order
    (data/showroomSearch.ts) — Kitchen → the next kitchen → the one after,
    never into a bathroom. It is worked out for the room ON SCREEN and drawn
    as two arrows on its floor, a little either side of the way you face on
    arriving: the previous room to the left, the next to the right. Leaving
    the category is what Back, the room bar and the Rooms list are for.
  */
  const queue = shownRoom.id === 'showroom' ? null : roomQueue(records, shownRoom.id)
  const queueSpots: QueueSpot[] = []
  if (queue && here && !touring) {
    for (const [kind, to, du] of [['prev', queue.prev, -QUEUE_SPREAD], ['next', queue.next, QUEUE_SPREAD]] as const) {
      const entry = to ? showroomRoom(to.spaceId)?.entry : undefined
      if (!to || !entry) continue
      queueSpots.push({
        from: here.id, to: entry, kind, name: to.name,
        title: `${kind === 'prev' ? 'Previous' : 'Next'} ${queue.category.toLowerCase()}`,
        u: (here.facing + du + 1) % 1, v: QUEUE_V,
      })
    }
  }

  return (
    <div className={`vsr vsr--room ${presentMode ? 'is-present' : ''}`}>
      <h1 className="sr-only">{shownRoom.name}{here && places.length > 1 ? ` — ${here.name}` : ''} · TT Virtual Showroom</h1>
      <div className="vsr__stage" ref={stage} onPointerDown={touring ? endTour : undefined}>
        <Suspense fallback={null}>
          <ShowroomViewer
            key={build}
            viewId={viewId}
            look={lookParam ? ({ id: viewId, ...lookParam } satisfies ViewerLook) : null}
            queue={queueSpots}
            onGo={(to) => { setHint(false); setPhoto(false); go(to) }}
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

        {drawer && (
          <aside className="vsr__drawer" role="dialog"
            aria-label={drawer.kind === 'details' ? 'About this room' : 'Find a room'}
            onPointerDown={(e) => e.stopPropagation()}>
            <header className="vsr__drawerhead">
              <h2>{drawer.kind === 'details' ? 'About this room'
                : drawer.wing ? `Rooms in ${drawer.wing.name}` : 'Rooms in the showroom'}</h2>
              <button onClick={() => setDrawer(null)} aria-label="Close">×</button>
            </header>
            <div className="vsr__drawerbody">
              {drawer.kind === 'details' ? (
                <RoomDetails record={records.find((r) => r.spaceId === shownRoom.id) ?? null} />
              ) : (
                <RoomFinder records={records} loaded={recordsLoaded} error={recordsError}
                  wing={drawer.wing} onOpen={enter} onRetry={() => void loadStudio()} />
              )}
            </div>
          </aside>
        )}

        {studio && photo && (
          <div className="vsr__photo">
            <img src={assetUrl(studio.imageKey, 'full')} alt={studio.name} />
          </div>
        )}

        {/* ---- the chrome: small, at the edges, never over the middle ---- */}

        <div className="vsr__top">
          <button className="vsr__chip vsr__back" onClick={goBack}
            aria-label={backTo ? `Back to ${backTo.name}` : 'Back to the showroom overview'}>
            <ArrowLeft /> <span>{backTo ? backTo.name : 'Showroom'}</span>
          </button>
          <div className="vsr__where">
            <strong>{shownRoom.name}</strong>
            {places.length > 1 && here && <em>{here.name}</em>}
            {queue && queue.rooms.length > 1
              ? <em>{queue.category} · {queue.index + 1} of {queue.rooms.length}</em>
              : studio && <em>{studio.category}</em>}
          </div>
          {/* A studio room: the picture it was made from, the same room flat. */}
          {studio && (
            <button className={`vsr__chip ${photo ? 'is-on' : ''}`} onClick={() => setPhoto((v) => !v)}
              aria-pressed={photo}>
              {photo ? '360° view' : 'Photo'}
            </button>
          )}
          {/* Send this generated room to a client: a link and QR to its picture
              and tiles (by code), opened as a PDF on their phone. */}
          {studio && studio.status === 'ready' && (
            <button className="vsr__chip" onClick={() => void shareNow([{ kind: 'showroom', roomId: studio.id }], studio.name)}
              aria-label={`Share ${studio.name}`}>
              <ShareGlyph /> <span>Share</span>
            </button>
          )}
          {touring && stop >= 0 && (
            <button className="vsr__chip vsr__touring" onClick={endTour} aria-label="Stop the quick tour">
              <span className="vsr__tourdot" aria-hidden /> Quick tour · {stop + 1} of {TOUR.length}
              <span className="vsr__tourstop">Stop</span>
            </button>
          )}
          <span className="vsr__grow" />
          <button className="vsr__chip" onClick={() => setDrawer({ kind: 'find', wing: wingById(here?.id) ?? null })}
            aria-label="Find a room">
            <SearchGlyph /> <span>Rooms</span>
          </button>
          {shownRoom.id !== 'showroom' && (
            <button className="vsr__chip" onClick={() => setDrawer({ kind: 'details' })} aria-label="About this room">
              <InfoGlyph /> <span>Details</span>
            </button>
          )}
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
            <DragGlyph /> {studio && queueSpots.length === 0 ? 'Drag to look around the room' : 'Drag to look around · tap an arrow on the floor to move'}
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
function SearchGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg> }
function ShareGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><circle cx="17.5" cy="5.8" r="2.5" /><circle cx="6.5" cy="12" r="2.5" /><circle cx="17.5" cy="18.2" r="2.5" /><path d="M8.8 10.7l6.4-3.6M8.8 13.3l6.4 3.6" /></svg> }
function InfoGlyph() { return <svg viewBox="0 0 24 24" width="17" height="17" {...G}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></svg> }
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
