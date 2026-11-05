import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { repository, getCatalogueVersion } from '../data/repository'
import { corsSafeAssetUrl } from './TileImage'
import type { Render, Room } from '../data/types'
import './ShowroomScene.css'

/*
  TT VIRTUAL SHOWROOM — a tile showroom you can walk through.

  Every mockup in TTMockup is a ROOM here: a real alcove off a central atrium,
  with the mockup hung across its back wall at the size it would be printed on
  a showroom panel. Every mockup the AI made in Free Style hangs in its own
  GALLERY WING off the same atrium. You arrive in the middle, turn on the spot
  to see every doorway at once, and walk into the one the client reacted to.

  ── WHY A HUB AND NOT A CORRIDOR ───────────────────────────────────────────

  A corridor puts half the rooms behind you and makes the far ones a walk. In
  a hub every room is one turn and one step away, and the centre is a real
  place to stand and present from — which is what a showroom floor IS. The AI
  wing is the one corridor, because it is a gallery: you walk down it past the
  pictures, the way the reference tour walks down its hall of room sets.

  ── HOW YOU MOVE: STREET VIEW ──────────────────────────────────────────────

  The building is a GRAPH of places to stand, each with the places it connects
  to. Standing on one, a chevron on the floor points at each connected place,
  named — tap it and you walk there. That is the reference tour's own idiom
  (a white arrow on the floor, tap, move), and it means a walk can only ever
  follow a real connection: from a room you go back through its doorway, never
  through a wall into the next one. Tapping the floor still works and picks the
  connected place nearest the tap. A route across the building (the plan, the
  Back button, a link from another screen) walks it stop by stop.

  ── THE PLAN IS THE DATA ───────────────────────────────────────────────────

  Nothing here is hand-placed. The building is generated from
  repository.allMockups() — every mockup that HAS a picture — and the saved AI
  renders handed in by the screen, so:

    · photograph a mockup and its room appears, correctly sized and lit;
    · keep an AI mockup and it is hung in the wing;
    · the hub grows its radius as rooms are added, so an opening never
      narrows to a slot;
    · a showroom with nothing to hang yet says so, instead of rendering an
      empty building.

  ── LIGHT, BECAUSE THE APP IS ──────────────────────────────────────────────

  Plaster walls, an oat tiled floor, warm cream soffits and walnut reveals —
  the app's own seven colours (styles/tokens.css), standing up. The mockups
  are the only saturated things in it, which is the point: in a real showroom
  the building is quiet and the materials are loud.

  ── WHAT IT COSTS ──────────────────────────────────────────────────────────

  · RENDER ON DEMAND. No permanent loop; a frame is scheduled only when
    something moved. Standing still costs nothing, which matters on an iPad
    a salesperson is holding for an hour.
  · No shadow maps, no post-processing, no reflection passes. Lambert and
    Basic materials, shared geometry.
  · EVERY PICTURE STARTS SMALL. Each mockup is hung from its 'card' size;
    only the pictures where you are standing are swapped for the full one,
    and swapped back when you leave. Thirty full-size mockups would be half a
    gigabyte of texture — more than an iPad will give a web page.
  · Raycasting on pointer events only, against a short list — never per frame.
  · Everything disposed on unmount, including the WebGL context.
*/

/* ------------------------------------------------------------- the building */

const WALL_H = 4.6            // hub and rooms share a ceiling height
const EYE = 1.62              // standing eye level
const FOV = 62

const ROOM_W = 7.4            // an alcove, inside face to inside face
const ROOM_D = 6.6
const OPENING_H = 4.0         // how tall a portal stands
const OPENING_MAX_W = 6.6     // and the widest one ever gets
const ARC_PER_ROOM = 8.6      // hub wall length each room needs

/*
  THE AI WING. A gallery hall, pictures down both long walls in pairs, one
  place to stand opposite each pair. It is no wider than a room so it can take
  any slot on the hub without touching its neighbours.
*/
const WING_W = 7.4
const BAY = 4.8               // hall length each facing pair of pictures takes
const WING_IN = 2.2           // from the doorway to the first bay
const WING_END = 1.6          // after the last bay, before the end wall
const WING_PANEL_W = 3.7
const WING_PANEL_H = 2.4
const WING_PANEL_Y = 2.3
/* An iPad cannot hold everything anybody ever made; the newest are hung. */
export const WING_MAX = 24

/*
  THE MOCKUP, hung on the back wall.

  PANEL_Y is the centre, and it is high on purpose. The panel used to be
  centred at 2.15 with a 3.3 drop, which put its bottom edge 500mm off the
  floor — nobody hangs a picture at ankle height, and it swallowed the floor
  of the room so completely that there was nowhere left to tap to walk in.
  Hung at 2.45 it clears a metre of floor, which is both how a display panel
  is really set out and what gives the room a floor to walk on.
*/
const PANEL_MAX_W = 5.4
const PANEL_MAX_H = 2.8
const PANEL_Y = 2.45

/*
  How much of the screen the reading panel takes when a mockup is being looked
  at. The picture is framed into what is LEFT of that rather than centred and
  then half covered by the card describing it — which is the difference
  between a considered composition and an accident.
*/
const CARD_SHARE = 0.42
/* Below this the card lies across the bottom instead of beside the picture. */
const CARD_BESIDE_MIN_PX = 900
const CARD_SHARE_TALL = 0.56

const GLIDE_MS = 900
const HOP_MS = 620            // one stop of a longer route
const ENTRY_MS = 1700
const TAP_SLOP = 7
/* How far the view narrows mid-walk: the Street View "lunge" that makes a
   move read as moving forward rather than as the room sliding past. */
const LUNGE_FOV = 7
/* Standing still, the gaze rests a little below level — Street View's own —
   so the arrows on the floor ahead are in the bottom of the frame. */
const REST_PITCH = -0.1

/* The seven colours, as three.js wants them. */
const PLASTER = 0xE9DCC5      // Sunlit Plaster — the walls
const CREAM = 0xFBF5EA        // Warm Cream — soffits, frames, panels
const OAT = 0xF1E7D5          // Oat — the floor
const WALNUT = 0x9C6326       // Walnut Amber — reveals, markers, the accent

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

/*
  How wide the hub must be for N rooms to each keep a usable frontage — and no
  wider. A fixed radius that suits eight rooms is a lobby standing empty when
  there are three, so the building is only ever as big as it has reason to be.
  The floor of 5.6 is just far enough back to see a whole opening at once.
*/
const hubRadiusFor = (n: number) => Math.max(5.6, (n * ARC_PER_ROOM) / (2 * Math.PI))

/*
  AND HOW WIDE ITS OPENING IS.

  A fixed opening in a hub sized for the rooms it has leaves more wall than
  door when there are only a few — three holes punched in a drum, which is
  what this looked like before. Taking two-thirds of each room's frontage
  keeps the pier narrower than the opening beside it at any count, so the wall
  always reads as a colonnade rather than as a wall somebody cut doors into.
*/
const openingWidthFor = (radius: number, n: number) =>
  Math.min(OPENING_MAX_W, ((2 * Math.PI * radius) / n) * 0.66)

/* ------------------------------------------------------------ what hangs */

/*
  ONE THING ON A WALL, whichever studio it came from. A TTMockup mockup and an
  AI render are different records with different jobs, but in the building
  they are both a picture with tiles in it — and the card outside needs to know
  which, because only one of them is a photograph.
*/
export interface Exhibit {
  /** 'm:<roomId>' for a TTMockup mockup, 'r:<renderId>' for an AI render. */
  key: string
  kind: 'mockup' | 'ai'
  id: string
  name: string
  category: string
  description: string
  imageKey: string
  productIds: string[]
  /** The AI render itself, so the card can say which tile went where. */
  render?: Render
}

export const mockupExhibit = (room: Room): Exhibit => ({
  key: `m:${room.id}`, kind: 'mockup', id: room.id, name: room.name, category: room.category,
  description: room.description, imageKey: room.renderKey!, productIds: room.productIds,
})

export const renderExhibit = (r: Render): Exhibit => ({
  key: `r:${r.id}`, kind: 'ai', id: r.id, name: r.name || 'AI mockup', category: 'AI design impression',
  description: r.description, imageKey: r.imageKey, productIds: r.productIds, render: r,
})

/** A place to stand, as the screen outside draws it on the plan. */
export interface Stop {
  label: string
  /** 'hub' | 'room' | 'wing' — what kind of place, for the plan's key. */
  area: 'hub' | 'room' | 'wing'
  x: number
  z: number
  links: number[]
}

/* --------------------------------------------------------------- textures */

/*
  THE FLOOR IS TILED, because this is a tile showroom and a flat colour would
  be the one surface in the building that is not made of the product. Large
  format, laid square, with grout a shade darker than the tile — the floor a
  showroom actually specifies for itself.
*/
function floorTexture(): THREE.CanvasTexture {
  const S = 512
  const c = document.createElement('canvas')
  c.width = c.height = S
  const g = c.getContext('2d')!

  g.fillStyle = '#F1E7D5'
  g.fillRect(0, 0, S, S)

  /* Faint movement in the face, so a big floor does not read as paper. */
  for (let i = 0; i < 340; i++) {
    const x = Math.random() * S
    const y = Math.random() * S
    g.fillStyle = `rgba(141,129,117,${0.012 + Math.random() * 0.03})`
    g.beginPath()
    g.ellipse(x, y, 10 + Math.random() * 64, 4 + Math.random() * 20, Math.random() * Math.PI, 0, Math.PI * 2)
    g.fill()
  }

  /* One grout joint per edge: the texture repeats, so drawing two would
     double every line where the tiles meet. */
  g.strokeStyle = 'rgba(141,129,117,.36)'
  g.lineWidth = 3
  g.beginPath()
  g.moveTo(0, 1.5); g.lineTo(S, 1.5)
  g.moveTo(1.5, 0); g.lineTo(1.5, S)
  g.stroke()

  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/*
  A PLACE TO STAND: the ring drawn into a texture on a plain disc, rather than
  built as ring geometry.

  A geometric ring is a hole. Seen across a room its band is two or three
  pixels of anything — too thin to aim at, and too thin to READ as a place
  rather than a smudge on the floor. A disc carrying the ring gives it a soft
  fill that says "stand here" and a silhouette that survives perspective.
*/
function markerTexture(): THREE.CanvasTexture {
  const S = 128
  const c = document.createElement('canvas')
  c.width = c.height = S
  const g = c.getContext('2d')!
  const mid = S / 2

  /* A soft fill, so the spot reads as somewhere to stand, not just an outline. */
  const fill = g.createRadialGradient(mid, mid, 0, mid, mid, mid)
  fill.addColorStop(0, 'rgba(156,99,38,.20)')
  fill.addColorStop(0.62, 'rgba(156,99,38,.10)')
  fill.addColorStop(1, 'rgba(156,99,38,0)')
  g.fillStyle = fill
  g.beginPath()
  g.arc(mid, mid, mid, 0, Math.PI * 2)
  g.fill()

  g.strokeStyle = 'rgba(156,99,38,.85)'
  g.lineWidth = 7
  g.beginPath()
  g.arc(mid, mid, mid * 0.6, 0, Math.PI * 2)
  g.stroke()

  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/*
  THE WAY ON — a chevron on the floor with the name of where it goes.

  The reference tour's arrow is a thin white chevron with a soft shadow, which
  reads on any floor; this is the same, with a walnut keyline so it belongs to
  this building, and the destination under it, because "forward" means nothing
  in a hub with nine doorways. Drawn pointing UP the canvas, which the mesh
  turns to point along the floor at its destination.
*/
function chevronCanvas(label: string): HTMLCanvasElement {
  const W = 320
  const H = 300
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const mid = W / 2

  const arrow = () => {
    g.beginPath()
    g.moveTo(mid - 78, 120)
    g.lineTo(mid, 46)
    g.lineTo(mid + 78, 120)
  }
  g.lineCap = 'round'
  g.lineJoin = 'round'
  /* Shadow, keyline, then the white stroke — legible on cream and on a photo. */
  g.strokeStyle = 'rgba(46,39,32,.28)'
  g.lineWidth = 40
  g.save(); g.translate(0, 6); arrow(); g.stroke(); g.restore()
  g.strokeStyle = '#9C6326'
  g.lineWidth = 30
  arrow(); g.stroke()
  g.strokeStyle = '#FFFFFF'
  g.lineWidth = 18
  arrow(); g.stroke()

  /* The destination, on a pill so it stays readable over a busy floor. */
  const text = label.length > 26 ? `${label.slice(0, 25)}…` : label
  let size = 34
  g.font = `600 ${size}px Helvetica, Arial, sans-serif`
  while (g.measureText(text).width > W - 44 && size > 20) {
    size -= 2
    g.font = `600 ${size}px Helvetica, Arial, sans-serif`
  }
  const tw = g.measureText(text).width
  const ph = size + 22
  const py = 196
  g.fillStyle = 'rgba(251,245,234,.94)'
  g.beginPath()
  g.roundRect(mid - tw / 2 - 18, py - ph / 2, tw + 36, ph, ph / 2)
  g.fill()
  g.strokeStyle = 'rgba(156,99,38,.55)'
  g.lineWidth = 2
  g.stroke()
  g.fillStyle = '#2E2720'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, mid, py + 1)
  return c
}

/* One soft falloff, shared by every pool of light on the floor. */
function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.4, 'rgba(255,255,255,.34)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/*
  THE SIGN OVER EACH OPENING — the room's name and what it is.

  Drawn rather than DOM because it belongs to the wall: it has to turn with
  the building, catch its light and go round the corner out of sight. Bark on
  cream, set wide, the way real showroom signage is cut.
*/
function signTexture(name: string, kicker: string): HTMLCanvasElement {
  const W = 768
  const H = 176
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!

  g.fillStyle = '#FBF5EA'
  g.fillRect(0, 0, W, H)

  const title = name.toUpperCase()
  g.fillStyle = '#2E2720'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  /* Shrink to fit rather than clip: a long mockup name is the owner's, and
     truncating it in the architecture would be rude. */
  let size = 62
  g.font = `600 ${size}px Georgia, "Times New Roman", serif`
  while (g.measureText(title).width > W - 96 && size > 26) {
    size -= 2
    g.font = `600 ${size}px Georgia, "Times New Roman", serif`
  }
  g.fillText(title, W / 2, H / 2 - 16)

  if (kicker) {
    g.fillStyle = '#9C6326'
    g.font = '500 25px Helvetica, Arial, sans-serif'
    g.fillText(kicker.toUpperCase().split('').join(' '), W / 2, H / 2 + 42)
  }

  /* A walnut rule under the name, as a cut sign has. */
  g.fillStyle = '#9C6326'
  g.fillRect(W / 2 - 46, H - 26, 92, 3)

  return c
}

/*
  THE LABEL UNDER AN AI PICTURE. It says, on the wall itself, that this is a
  design impression — the tiles are real products, the room is not a
  photograph — so nobody standing in front of it has to ask.
*/
function plaqueCanvas(name: string): HTMLCanvasElement {
  const W = 640
  const H = 120
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#FBF5EA'
  g.fillRect(0, 0, W, H)
  g.fillStyle = '#9C6326'
  g.fillRect(0, 0, 6, H)
  g.textAlign = 'left'
  g.textBaseline = 'middle'
  g.fillStyle = '#2E2720'
  let size = 36
  g.font = `600 ${size}px Georgia, "Times New Roman", serif`
  const title = name.length > 40 ? `${name.slice(0, 39)}…` : name
  while (g.measureText(title).width > W - 56 && size > 20) {
    size -= 2
    g.font = `600 ${size}px Georgia, "Times New Roman", serif`
  }
  g.fillText(title, 28, 44)
  g.fillStyle = '#9C6326'
  g.font = '600 19px Helvetica, Arial, sans-serif'
  g.fillText('A I   D E S I G N   I M P R E S S I O N', 28, 88)
  return c
}

/* What a picture that could not be fetched shows instead of a blank. */
function unavailableCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 480
  c.height = 300
  const g = c.getContext('2d')!
  g.fillStyle = '#EDE3D2'
  g.fillRect(0, 0, 480, 300)
  g.fillStyle = '#8D8175'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.font = '500 24px Helvetica, Arial, sans-serif'
  g.fillText('Picture unavailable', 240, 140)
  g.font = '400 17px Helvetica, Arial, sans-serif'
  g.fillText('Check the connection and reopen the showroom', 240, 176)
  return c
}

/* --------------------------------------------------------------- the scene */

/** What the screen outside can ask the building to do. */
export interface ShowroomApi {
  /** Step back out of a mockup, to the place you stood to see it. */
  exitFocus(): void
  /** Walk back to the centre of the showroom. */
  goCentre(): void
  /** Walk back to where you were before the last move. */
  back(): void
  /** Walk to a place on the plan, by the building's own connections. */
  travelTo(stop: number): void
  /** Walk to a picture and step up to it. False if it is not hung here. */
  show(key: string): boolean
  /** Every place to stand, for the plan. */
  stops(): Stop[]
}

export type ShowroomFailure = 'unsupported' | 'lost'

export function ShowroomScene({
  renders, start, onFocus, onReady, onEmpty, onArrive, onHeading, onLoading, onFailure,
}: {
  /** Saved AI renders to hang in the wing — empty for none, or signed out. */
  renders: Render[]
  /** An exhibit key to walk to and step up to once you have arrived. */
  start?: string | null
  /** The picture now filling the view, or null on stepping back from one. */
  onFocus: (exhibit: Exhibit | null) => void
  onReady?: (api: ShowroomApi) => void
  /** Called when there is nothing to build a showroom out of. */
  onEmpty?: (empty: boolean) => void
  /** Arrived somewhere: which stop, and whether there is anywhere to go back to. */
  onArrive?: (stop: number, canBack: boolean) => void
  /** Which way the camera faces, radians; called per frame while it turns. */
  onHeading?: (yaw: number) => void
  /** Pictures fetched so far, of how many. */
  onLoading?: (loaded: number, total: number) => void
  /** The device cannot draw the building, or lost the ability to mid-walk. */
  onFailure?: (why: ShowroomFailure) => void
}) {
  const mount = useRef<HTMLDivElement>(null)
  const version = getCatalogueVersion()

  /* Props read through refs: the building is constructed once, and should not
     be torn down because a parent re-rendered. */
  const cb = useRef({ onFocus, onReady, onEmpty, onArrive, onHeading, onLoading, onFailure })
  cb.current = { onFocus, onReady, onEmpty, onArrive, onHeading, onLoading, onFailure }
  const startRef = useRef(start)
  startRef.current = start

  useEffect(() => {
    const host = mount.current
    if (!host) return

    /*
      EVERY MOCKUP THAT HAS A PICTURE. allMockups() already excludes the ones
      still waiting to be photographed, so a room only exists once there is
      something to hang in it — and appears by itself the day there is.
    */
    const rooms = repository.allMockups().map(mockupExhibit)
    const gallery = renders.slice(0, WING_MAX).map(renderExhibit)
    const hasWing = gallery.length > 0
    const empty = rooms.length === 0 && !hasWing
    cb.current.onEmpty?.(empty)
    if (empty) return

    /* The wing takes the last slot on the hub, like one more room. */
    const N = rooms.length + (hasWing ? 1 : 0)
    const HUB_R = hubRadiusFor(N)
    const STEP = (Math.PI * 2) / N
    const bays = Math.ceil(gallery.length / 2)
    const WING_L = WING_IN + bays * BAY + WING_END

    /* ---- renderer ----
       A device that cannot make a WebGL context — an old iPad in low power, a
       locked-down browser — gets told so, not a blank stage. */
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: dpr < 1.5, powerPreference: 'high-performance' })
    } catch {
      cb.current.onFailure?.('unsupported')
      return
    }
    renderer.setPixelRatio(dpr)
    renderer.setSize(host.clientWidth, host.clientHeight)
    /*
      A LIT ROOM, NOT A LIT SUBJECT. Filmic tone mapping rolls highlights off
      and would turn cream walls grey; this building is meant to read as
      daylight on plaster, so the mapping stays neutral and the exposure sits
      just under 1 to keep the mockups the brightest thing in view.
    */
    renderer.toneMapping = THREE.NoToneMapping
    renderer.setClearColor(PLASTER)
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    /* Distance haze in plaster, so the far side of a big hub softens rather
       than ending at a hard edge — but never before the end of the wing. */
    scene.fog = new THREE.Fog(PLASTER, HUB_R * 1.6, Math.max(HUB_R * 4.6, WING_L + 12))

    const camera = new THREE.PerspectiveCamera(FOV, host.clientWidth / host.clientHeight, 0.1, 160)

    const disposables: { dispose(): void }[] = []
    const track = <T extends { dispose(): void }>(x: T): T => { disposables.push(x); return x }

    const plane = track(new THREE.PlaneGeometry(1, 1))
    const box = track(new THREE.BoxGeometry(1, 1, 1))
    const glowTex = track(glowTexture())
    const missingTex = track(new THREE.CanvasTexture(unavailableCanvas()))
    missingTex.colorSpace = THREE.SRGBColorSpace

    /* ---- light ----

       THE WHOLE BUILDING IS ONE FAMILY OF CREAMS, so it lives or dies on how
       much tonal separation the light gives it. Lit flat it collapses into a
       single beige surface and the architecture disappears; this is a low
       bounce plus a clear direction, so a wall facing the skylight reads
       brighter than the one beside it and a corner is legible as a corner.
    */
    scene.add(new THREE.HemisphereLight(CREAM, OAT, 1.15))
    const sun = new THREE.DirectionalLight(0xFFFBF2, 1.05)
    sun.position.set(5, 16, 3)
    scene.add(sun)
    /* A cool fill from the opposite side, so shadowed plaster goes soft
       rather than muddy. */
    const fill = new THREE.DirectionalLight(0xE8EEF4, 0.3)
    fill.position.set(-7, 5, -6)
    scene.add(fill)

    /* ---- shared materials ---- */
    const plasterMat = track(new THREE.MeshLambertMaterial({ color: PLASTER }))
    const plasterBack = track(new THREE.MeshLambertMaterial({ color: PLASTER, side: THREE.BackSide }))
    const creamMat = track(new THREE.MeshLambertMaterial({ color: CREAM }))
    const walnutMat = track(new THREE.MeshLambertMaterial({ color: WALNUT }))
    /* A light fitting is a light, not a lit surface: it opts out of shading
       so it stays the brightest thing in the ceiling. */
    const lampMat = track(new THREE.MeshBasicMaterial({ color: 0xFFFDF8, toneMapped: false }))

    /* ---- the floor ----

       One tiled plane under the whole building, large enough to run out past
       the far wall of the deepest room — or the end of the wing. */
    const floorTex = track(floorTexture())
    const FLOOR_R = HUB_R + Math.max(ROOM_D, hasWing ? WING_L : 0) + 6
    floorTex.repeat.set(FLOOR_R / 1.2, FLOOR_R / 1.2)
    const floor = new THREE.Mesh(
      track(new THREE.CircleGeometry(FLOOR_R, 72)),
      track(new THREE.MeshLambertMaterial({ map: floorTex })),
    )
    floor.rotation.x = -Math.PI / 2
    scene.add(floor)

    /* ---- the hub ----

       The wall is not a cylinder with holes cut in it: it is the PIERS
       BETWEEN the openings, one arc each, which is how the building would
       actually be built and costs one mesh per pier. */
    /*
      Where a room sits on the compass, and where that is in the CYLINDER's own
      angle. three.js lays a cylinder out as (r·sin θ, r·cos θ) — θ measured
      from +Z, turning towards +X — while the rooms are placed the ordinary
      way, (r·cos a, r·sin a) from +X. The two run in opposite directions, so a
      pier written in compass degrees would sit on the wrong side of its
      opening. This is the one line that converts between them.
    */
    const bearingOf = (i: number) => i * STEP + STEP / 2
    const thetaOf = (a: number) => Math.PI / 2 - a

    const openingW = openingWidthFor(HUB_R, N)
    const halfOpening = Math.asin(Math.min(0.92, openingW / 2 / HUB_R))
    for (let i = 0; i < N; i++) {
      /* From the edge of this room's opening round to the edge of the next. */
      const from = thetaOf(bearingOf(i)) + halfOpening
      const span = STEP - halfOpening * 2
      if (span <= 0.02) continue
      const pier = new THREE.Mesh(
        track(new THREE.CylinderGeometry(HUB_R, HUB_R, WALL_H, Math.max(6, Math.ceil(span * 20)), 1, true, from, span)),
        plasterBack,
      )
      pier.position.y = WALL_H / 2
      scene.add(pier)
    }

    /* The soffit over the hub, with a skylight left open in the middle of it. */
    const SKY_R = Math.min(3.6, HUB_R * 0.38)
    const soffit = new THREE.Mesh(
      track(new THREE.RingGeometry(SKY_R, HUB_R + 0.4, 64)),
      track(new THREE.MeshLambertMaterial({ color: CREAM, side: THREE.DoubleSide })),
    )
    soffit.rotation.x = Math.PI / 2
    soffit.position.y = WALL_H
    scene.add(soffit)

    /*
      THE SKYLIGHT is the one bold thing in the building, and the reason the
      centre is worth standing in: a disc of flat daylight overhead, a walnut
      reveal around it, and a soft pool of it on the tiles below.
    */
    const sky = new THREE.Mesh(track(new THREE.CircleGeometry(SKY_R, 56)), lampMat)
    sky.rotation.x = Math.PI / 2
    sky.position.y = WALL_H - 0.01
    scene.add(sky)

    const reveal = new THREE.Mesh(
      track(new THREE.RingGeometry(SKY_R, SKY_R + 0.22, 56)),
      track(new THREE.MeshBasicMaterial({ color: WALNUT, side: THREE.DoubleSide, toneMapped: false })),
    )
    reveal.rotation.x = Math.PI / 2
    reveal.position.y = WALL_H - 0.03
    scene.add(reveal)

    const pool = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
      map: glowTex, color: 0xFFFFFF, transparent: true, opacity: 0.5,
      depthWrite: false, toneMapped: false,
    })))
    pool.rotation.x = -Math.PI / 2
    pool.position.y = 0.02
    pool.scale.set(SKY_R * 5, SKY_R * 5, 1)
    scene.add(pool)
    scene.add(new THREE.PointLight(0xFFF6E6, 26, HUB_R * 2.4, 2).translateY(WALL_H - 0.6))

    /* ---- the places to stand ---- */

    /* `pitch` is where the gaze rests on arrival: a little down in the hub and the
       wing, to see the arrows; level in a room, to see the whole picture. */
    interface Node { x: number; z: number; yaw: number; pitch: number; label: string; area: Stop['area']; links: number[] }
    const nodes: Node[] = [{ x: 0, z: 0, yaw: 0, pitch: REST_PITCH, label: 'Centre', area: 'hub', links: [] }]
    const link = (a: number, b: number) => {
      if (!nodes[a]!.links.includes(b)) nodes[a]!.links.push(b)
      if (!nodes[b]!.links.includes(a)) nodes[b]!.links.push(a)
    }

    /* ---- what hangs, and where you stand to see it ---- */

    interface Hung {
      exhibit: Exhibit
      panel: THREE.Mesh
      frame: THREE.Mesh
      mat: THREE.MeshBasicMaterial
      node: number
      maxW: number
      maxH: number
      /** The card-size picture, kept for as long as the building stands. */
      small: THREE.Texture | null
      /** The full picture, only while somebody is standing in front of it. */
      big: THREE.Texture | null
      bigWanted: boolean
    }
    const hung: Hung[] = []
    const hungOf = new Map<THREE.Object3D, Hung>()

    const frameAndPanel = (group: THREE.Group, maxW: number, maxH: number) => {
      const frame = new THREE.Mesh(box, creamMat)
      frame.scale.set(maxW + 0.34, maxH + 0.34, 0.12)
      group.add(frame)
      const mat = track(new THREE.MeshBasicMaterial({ color: OAT, toneMapped: false }))
      const panel = new THREE.Mesh(plane, mat)
      panel.scale.set(maxW, maxH, 1)
      group.add(panel)
      return { frame, panel, mat }
    }

    const hang = (exhibit: Exhibit, panel: THREE.Mesh, frame: THREE.Mesh, mat: THREE.MeshBasicMaterial,
      node: number, maxW: number, maxH: number) => {
      const h: Hung = { exhibit, panel, frame, mat, node, maxW, maxH, small: null, big: null, bigWanted: false }
      hung.push(h)
      hungOf.set(panel, h)
    }

    /* A portal in the hub wall, for a room or the wing: cream frame, walnut
       reveal, the name cut into its head. */
    const portal = (group: THREE.Group, title: string, kicker: string) => {
      const head = new THREE.Mesh(box, creamMat)
      head.scale.set(openingW + 1.0, WALL_H - OPENING_H, 0.34)
      head.position.set(0, WALL_H - (WALL_H - OPENING_H) / 2, HUB_R)
      group.add(head)
      for (const sx of [-1, 1]) {
        const jamb = new THREE.Mesh(box, creamMat)
        jamb.scale.set(0.5, WALL_H, 0.34)
        jamb.position.set(sx * (openingW / 2 + 0.25), WALL_H / 2, HUB_R)
        group.add(jamb)
      }
      const soffitLine = new THREE.Mesh(box, walnutMat)
      soffitLine.scale.set(openingW, 0.05, 0.06)
      soffitLine.position.set(0, OPENING_H, HUB_R + 0.16)
      group.add(soffitLine)

      const signTex = track(new THREE.CanvasTexture(signTexture(title, kicker)))
      signTex.colorSpace = THREE.SRGBColorSpace
      const sign = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false })))
      sign.scale.set(3.3, 0.76, 1)
      sign.position.set(0, WALL_H - 0.78, HUB_R - 0.19)
      sign.rotation.y = Math.PI
      group.add(sign)
    }

    /*
      Each room is built facing down its own +Z and then turned to its
      bearing, so everything inside can be written in plain local
      coordinates — the alternative is trigonometry on every wall.
    */
    const slotGroup = (i: number) => {
      const group = new THREE.Group()
      group.rotation.y = -bearingOf(i) + Math.PI / 2
      scene.add(group)
      return group
    }
    /* Local (x, z) in slot i, to world — and the yaw that faces outward down it. */
    const toWorld = (i: number, x: number, z: number) => {
      const a = bearingOf(i)
      /* The group's local +Z points along the bearing; local +X is a quarter
         turn clockwise of it, seen from above. */
      return {
        x: Math.cos(a) * z + Math.sin(a) * x,
        z: Math.sin(a) * z - Math.cos(a) * x,
      }
    }
    /* The camera looks down -Z at yaw 0, so facing outward along a bearing is
       the bearing itself turned a quarter and mirrored. */
    const outwardYaw = (i: number) => -bearingOf(i) + Math.PI / 2 + Math.PI

    rooms.forEach((exhibit, i) => {
      const group = slotGroup(i)
      const half = ROOM_W / 2
      const back = HUB_R + ROOM_D

      /* Side walls, and the back wall the mockup hangs on. */
      for (const sx of [-1, 1]) {
        const side = new THREE.Mesh(box, plasterMat)
        side.scale.set(0.18, WALL_H, ROOM_D)
        side.position.set(sx * half, WALL_H / 2, HUB_R + ROOM_D / 2)
        group.add(side)
      }
      const rear = new THREE.Mesh(box, plasterMat)
      rear.scale.set(ROOM_W + 0.36, WALL_H, 0.18)
      rear.position.set(0, WALL_H / 2, back)
      group.add(rear)

      const lid = new THREE.Mesh(plane, creamMat)
      lid.rotation.x = Math.PI / 2
      lid.scale.set(ROOM_W, ROOM_D, 1)
      lid.position.set(0, WALL_H, HUB_R + ROOM_D / 2)
      group.add(lid)

      portal(group, exhibit.name, exhibit.category)

      /*
        THE MOCKUP, hung on the back wall. It starts at a sensible landscape
        size and is re-proportioned the moment its real picture arrives, so
        an upright mockup is not stretched while it loads.
      */
      const { frame, panel, mat } = frameAndPanel(group, PANEL_MAX_W, PANEL_MAX_H)
      frame.position.set(0, PANEL_Y, back - 0.18)
      panel.position.set(0, PANEL_Y, back - 0.24)
      panel.rotation.y = Math.PI

      /* Two downlights washing the panel, as a display wall is really lit. */
      for (const sx of [-1, 1]) {
        const can = new THREE.Mesh(track(new THREE.CylinderGeometry(0.17, 0.17, 0.09, 16)), lampMat)
        can.position.set(sx * 1.9, WALL_H - 0.06, back - 1.5)
        group.add(can)
      }
      const wash = new THREE.PointLight(0xFFF4E2, 12, ROOM_D * 1.5, 2)
      wash.position.set(0, WALL_H - 0.7, back - 2.0)
      group.add(wash)

      /*
        Where a person stands to look at it. A quarter of the way in: far enough
        to have the whole picture in front of them, near enough to be IN the
        room rather than peering at it through the doorway.
      */
      const at = toWorld(i, 0, HUB_R + ROOM_D * 0.24)
      nodes.push({ ...at, yaw: outwardYaw(i), pitch: 0.02, label: exhibit.name, area: 'room', links: [] })
      const n = nodes.length - 1
      link(0, n)
      hang(exhibit, panel, frame, mat, n, PANEL_MAX_W, PANEL_MAX_H)
    })

    /*
      THE AI WING — a gallery of everything kept from Free Style.

      Pictures face each other down both long walls in pairs, a place to stand
      on the centre line opposite each pair, and the places are chained: the
      doorway leads to the first pair, each pair to the next. Walking it is the
      reference tour's hall of room sets — one tap forward at a time.
    */
    if (hasWing) {
      const slot = N - 1
      const group = slotGroup(slot)
      const start = HUB_R
      const end = HUB_R + WING_L
      const half = WING_W / 2

      for (const sx of [-1, 1]) {
        const side = new THREE.Mesh(box, plasterMat)
        side.scale.set(0.18, WALL_H, WING_L)
        side.position.set(sx * half, WALL_H / 2, start + WING_L / 2)
        group.add(side)
      }
      const rear = new THREE.Mesh(box, plasterMat)
      rear.scale.set(WING_W + 0.36, WALL_H, 0.18)
      rear.position.set(0, WALL_H / 2, end)
      group.add(rear)

      const lid = new THREE.Mesh(plane, creamMat)
      lid.rotation.x = Math.PI / 2
      lid.scale.set(WING_W, WING_L, 1)
      lid.position.set(0, WALL_H, start + WING_L / 2)
      group.add(lid)

      /* Two lines of light down the ceiling — the linear coves the reference
         hall is lit by, and the thing that makes a long room read as long. */
      for (const sx of [-1, 1]) {
        const cove = new THREE.Mesh(box, lampMat)
        cove.scale.set(0.12, 0.04, WING_L - 1.2)
        cove.position.set(sx * 1.5, WALL_H - 0.03, start + WING_L / 2)
        group.add(cove)
      }
      /* Two lights, not one per bay: every point light is paid for by every
         surface in the building, on every frame. */
      for (const f of [0.3, 0.75]) {
        const lamp = new THREE.PointLight(0xFFF4E2, 16, WING_L * 0.7, 2)
        lamp.position.set(0, WALL_H - 0.6, start + WING_L * f)
        group.add(lamp)
      }

      portal(group, 'AI Mockups', `${gallery.length} from Free Style`)

      /* The end wall names the room, so the far end of the hall is a place
         rather than a dead stop. */
      const endTex = track(new THREE.CanvasTexture(signTexture('AI Mockups', 'Design impressions · real tiles')))
      endTex.colorSpace = THREE.SRGBColorSpace
      const endSign = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({ map: endTex, toneMapped: false })))
      endSign.scale.set(3.6, 0.83, 1)
      endSign.position.set(0, 2.5, end - 0.1)
      endSign.rotation.y = Math.PI
      group.add(endSign)

      let prev = 0
      for (let b = 0; b < bays; b++) {
        const zc = start + WING_IN + b * BAY + BAY / 2
        const at = toWorld(slot, 0, zc)
        nodes.push({
          ...at, yaw: outwardYaw(slot), pitch: REST_PITCH, area: 'wing',
          label: b === 0 ? 'AI Mockups' : `AI Mockups · ${b + 1}`, links: [],
        })
        const n = nodes.length - 1
        link(prev, n)
        prev = n

        /* Left wall first, so the newest picture is the first one you face. */
        ;[-1, 1].forEach((sx, k) => {
          const exhibit = gallery[b * 2 + k]
          if (!exhibit) return
          const { frame, panel, mat } = frameAndPanel(group, WING_PANEL_W, WING_PANEL_H)
          const x = sx * (half - 0.09)
          frame.position.set(x - sx * 0.06, WING_PANEL_Y, zc)
          frame.rotation.y = Math.PI / 2
          panel.position.set(x - sx * 0.13, WING_PANEL_Y, zc)
          /* Facing into the hall: the left wall's pictures face +X, the right's -X. */
          panel.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2
          hang(exhibit, panel, frame, mat, n, WING_PANEL_W, WING_PANEL_H)

          const plaqueTex = track(new THREE.CanvasTexture(plaqueCanvas(exhibit.name)))
          plaqueTex.colorSpace = THREE.SRGBColorSpace
          const plaque = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({ map: plaqueTex, toneMapped: false })))
          plaque.scale.set(1.6, 0.3, 1)
          /* Centred under its picture, on the same wall. */
          plaque.position.set(x - sx * 0.13, WING_PANEL_Y - WING_PANEL_H / 2 - 0.42, zc)
          plaque.rotation.y = panel.rotation.y
          group.add(plaque)
        })
      }
    }

    /* ---- the floor markers, and the way on ---- */

    /*
      GOOGLE-MAPS DISCS. A ring on the floor at every place worth standing —
      the signposts. The chevrons are the buttons.
    */
    const discGeo = track(new THREE.CircleGeometry(1.05, 32))
    const discMat = track(new THREE.MeshBasicMaterial({
      map: track(markerTexture()), transparent: true,
      depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    }))
    nodes.forEach((node) => {
      const d = new THREE.Mesh(discGeo, discMat)
      d.rotation.x = -Math.PI / 2
      d.position.set(node.x, 0.03, node.z)
      d.renderOrder = 3
      scene.add(d)
    })

    /* One chevron texture per destination, made the first time it is needed. */
    const chevronTex = new Map<number, THREE.CanvasTexture>()
    const chevronFor = (to: number) => {
      let t = chevronTex.get(to)
      if (!t) {
        t = track(new THREE.CanvasTexture(chevronCanvas(nodes[to]!.label)))
        t.colorSpace = THREE.SRGBColorSpace
        chevronTex.set(to, t)
      }
      return t
    }
    const chevrons = new THREE.Group()
    scene.add(chevrons)
    const chevronTo = new Map<THREE.Object3D, number>()

    /*
      THE WAY ON from where you stand: one chevron per connection, laid on the
      floor a stride ahead in its direction. Rebuilt on arrival, hidden while
      walking and while stepped up to a picture.
    */
    const showChevrons = (at: number | null) => {
      for (const c of [...chevrons.children]) {
        chevrons.remove(c)
        ;((c as THREE.Mesh).material as THREE.Material).dispose()
      }
      chevronTo.clear()
      if (at === null) return
      const here = nodes[at]!
      /* In a hub with many doorways the ring of arrows widens, so neighbours
         do not overlap — but never out past the doorways themselves. */
      const ring = Math.min(HUB_R - 1.2, Math.max(3.0, (here.links.length * 1.15) / (2 * Math.PI)))
      for (const to of here.links) {
        const dest = nodes[to]!
        const dx = dest.x - here.x
        const dz = dest.z - here.z
        const len = Math.hypot(dx, dz)
        if (len < 0.01) continue
        const ux = dx / len
        const uz = dz / len
        const r = Math.min(ring, len * 0.6)
        const mat = new THREE.MeshBasicMaterial({
          map: chevronFor(to), transparent: true, opacity: 0.92,
          depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
        })
        const m = new THREE.Mesh(plane, mat)
        m.scale.set(1.15, 1.08, 1)
        /* Ry(θ)·Rx(-90°): the canvas's "up" is laid along the floor and then
           turned to point at the destination. */
        m.rotation.set(-Math.PI / 2, Math.atan2(-ux, -uz), 0, 'YXZ')
        m.position.set(here.x + ux * r, 0.045, here.z + uz * r)
        m.renderOrder = 4
        chevrons.add(m)
        chevronTo.set(m, to)
      }
    }

    /* ---- the pictures: small first, full where you stand ---- */

    const proportion = (h: Hung, img: { width: number; height: number }) => {
      const ratio = img.width / Math.max(1, img.height)
      const w = Math.min(h.maxW, h.maxH * ratio)
      const ht = w / ratio
      h.panel.scale.set(w, ht, 1)
      h.frame.scale.set(w + 0.34, ht + 0.34, 0.12)
    }

    const textures = new Set<THREE.Texture>()
    /*
      One picture, with ONE retry. A dropped request on showroom Wi-Fi should
      not leave a blank on the wall; a picture that really is gone shows a
      card saying so, rather than an empty frame that looks like a bug.
    */
    const fetchPicture = (key: string, variant: string, done: (tex: THREE.Texture | null) => void) => {
      let tries = 0
      const attempt = () => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.decoding = 'async'
        img.onload = () => {
          if (disposed) return
          const tex = new THREE.Texture(img)
          tex.colorSpace = THREE.SRGBColorSpace
          tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
          tex.needsUpdate = true
          textures.add(tex)
          done(tex)
        }
        img.onerror = () => {
          if (disposed) return
          if (tries++ < 1) { window.setTimeout(attempt, 1200); return }
          done(null)
        }
        img.src = corsSafeAssetUrl(key, variant)
      }
      attempt()
    }

    const total = hung.length
    let loaded = 0
    cb.current.onLoading?.(0, total)
    for (const h of hung) {
      fetchPicture(h.exhibit.imageKey, 'card', (tex) => {
        loaded++
        cb.current.onLoading?.(loaded, total)
        if (!tex) {
          h.mat.map = missingTex
          h.mat.color.set(0xFFFFFF)
          h.mat.needsUpdate = true
          invalidate()
          return
        }
        h.small = tex
        /* The full picture may have beaten it here; never step down over it. */
        if (!h.big) {
          h.mat.map = tex
          h.mat.color.set(0xFFFFFF)
          h.mat.needsUpdate = true
          proportion(h, tex.image as HTMLImageElement)
        }
        invalidate()
      })
    }

    /* Swap the pictures where you stand up to full size, and the rest back. */
    const sharpen = (at: number | null, extra?: Hung | null) => {
      for (const h of hung) {
        const want = h.node === at || h === extra
        if (want && !h.bigWanted) {
          h.bigWanted = true
          fetchPicture(h.exhibit.imageKey, 'full', (tex) => {
            if (!tex) return
            if (!h.bigWanted) { tex.dispose(); textures.delete(tex); return }
            h.big = tex
            h.mat.map = tex
            h.mat.color.set(0xFFFFFF)
            h.mat.needsUpdate = true
            proportion(h, tex.image as HTMLImageElement)
            invalidate()
          })
        } else if (!want && h.bigWanted) {
          h.bigWanted = false
          if (h.big) {
            const big = h.big
            h.big = null
            if (h.small) h.mat.map = h.small
            h.mat.needsUpdate = true
            big.dispose()
            textures.delete(big)
          }
        }
      }
    }

    /* ---- state ---- */

    let yaw = 0
    let pitch = REST_PITCH
    let disposed = false
    let focused: Hung | null = null
    /** The stop you are standing at, or null between stops. */
    let here: number | null = null
    const history: number[] = []
    let glide: {
      from: THREE.Vector3; to: THREE.Vector3
      fromYaw: number; toYaw: number
      fromPitch: number; toPitch: number
      t0: number; ms: number
      entry?: boolean
      done?: () => void
    } | null = null

    /** Turn the short way round, so a walk never spins through 300°. */
    const shortestTurn = (from: number, to: number) => {
      let d = (to - from) % (Math.PI * 2)
      if (d > Math.PI) d -= Math.PI * 2
      if (d < -Math.PI) d += Math.PI * 2
      return from + d
    }

    const walkTo = (x: number, z: number, toYaw = yaw, toPitch = pitch, ms = GLIDE_MS, done?: () => void) => {
      glide = {
        from: camera.position.clone(), to: new THREE.Vector3(x, EYE, z),
        fromYaw: yaw, toYaw: shortestTurn(yaw, toYaw),
        fromPitch: pitch, toPitch,
        t0: performance.now(), ms, done,
      }
      invalidate()
    }

    const nearestNode = () => {
      let best = 0
      let d = Infinity
      nodes.forEach((n, i) => {
        const e = (n.x - camera.position.x) ** 2 + (n.z - camera.position.z) ** 2
        if (e < d) { d = e; best = i }
      })
      return best
    }

    const arrive = (at: number) => {
      here = at
      if (!focused) showChevrons(at)
      sharpen(at, focused)
      cb.current.onArrive?.(at, history.length > 0)
      invalidate()
    }

    /** The shortest walk between two stops, by the building's connections. */
    const route = (from: number, to: number): number[] => {
      if (from === to) return []
      const prev = new Map<number, number>([[from, -1]])
      const queue = [from]
      while (queue.length) {
        const n = queue.shift()!
        if (n === to) break
        for (const m of nodes[n]!.links) {
          if (!prev.has(m)) { prev.set(m, n); queue.push(m) }
        }
      }
      if (!prev.has(to)) return []
      const path: number[] = []
      for (let n = to; n !== from; n = prev.get(n)!) path.unshift(n)
      return path
    }

    /*
      WALK A ROUTE, one stop at a time — never in a straight line across the
      building, because a straight line from one room to another goes through
      a wall. Each stop faces the way the next one lies, so a route reads as
      walking rather than as being slid about.
    */
    const travel = (path: number[], then?: () => void, remember = true) => {
      if (focused) { focused = null; cb.current.onFocus(null) }
      if (path.length === 0) { then?.(); return }
      const start = here ?? nearestNode()
      if (remember && (history.length === 0 || history[history.length - 1] !== start)) history.push(start)
      if (history.length > 40) history.shift()
      here = null
      showChevrons(null)
      const step = (k: number) => {
        const to = path[k]!
        const node = nodes[to]!
        const last = k === path.length - 1
        const after = last ? null : nodes[path[k + 1]!]!
        /* Face the next leg, or, at the end, the way the place faces — except
           the centre, which faces nowhere: arriving there you keep looking the
           way you walked, as anybody walking into a room would. */
        const face = after ? Math.atan2(-(after.x - node.x), -(after.z - node.z))
          : node.area === 'hub' ? Math.atan2(-(node.x - camera.position.x), -(node.z - camera.position.z))
          : node.yaw
        walkTo(node.x, node.z, face, last ? node.pitch : REST_PITCH, path.length > 1 ? HOP_MS : GLIDE_MS, () => {
          if (last) { arrive(to); then?.() } else step(k + 1)
        })
      }
      step(0)
    }

    /*
      STEPPING UP TO A PICTURE. The camera walks square-on to the panel and
      stops at the distance that fills the view with it — "the wall comes to
      you" — and the room stays around it, which is the whole reason for not
      opening a full-screen picture instead.
    */
    const focusOn = (h: Hung) => {
      const p = new THREE.Vector3()
      h.panel.getWorldPosition(p)
      /* The way the picture faces, flattened onto the floor. */
      const facing = new THREE.Vector3()
      h.panel.getWorldDirection(facing)
      facing.y = 0
      facing.normalize()

      /*
        The card lies BESIDE the picture on a wide screen and ACROSS THE
        BOTTOM on a narrow one, so what is left for the picture is a strip on
        one side or a band at the top. The picture is sized to fit that strip
        with air around it, and then the camera is turned — or tilted — so the
        picture sits in the middle of it rather than in the middle of the
        screen, where the card would cover half of it.
      */
      const beside = host.clientWidth >= CARD_BESIDE_MIN_PX
      const freeW = beside ? 1 - CARD_SHARE : 1
      const freeH = beside ? 1 : 1 - CARD_SHARE_TALL
      /* Three-quarters of the strip, so the picture never touches an edge. */
      const AIR = 0.74

      const vTan = Math.tan((camera.fov * Math.PI) / 360)
      const hTan = vTan * camera.aspect
      let dist = Math.max(
        (h.panel.scale.y / 2) / (vTan * freeH * AIR),
        (h.panel.scale.x / 2) / (hTan * freeW * AIR),
      )
      /* In the wing the far wall is right behind you; never back through it. */
      if (nodes[h.node]!.area === 'wing') dist = Math.min(dist, WING_W - 0.7)

      const stand = new THREE.Vector3(p.x, 0, p.z).addScaledVector(facing, dist)
      const shiftX = beside ? CARD_SHARE : 0
      const shiftY = beside ? 0 : CARD_SHARE_TALL
      const panelY = p.y

      focused = h
      showChevrons(null)
      sharpen(h.node, h)
      cb.current.onFocus(h.exhibit)
      walkTo(
        stand.x, stand.z,
        /* Facing the picture is facing against the way it faces; turning the
           camera to its right slides the picture left, into the free strip. */
        Math.atan2(facing.x, facing.z) - Math.atan(shiftX * hTan),
        /* The panel hangs above standing height, and on a narrow screen it
           also has to ride above the card. */
        Math.atan2(panelY - EYE, dist) - Math.atan(shiftY * vTan),
        760,
      )
    }

    /* To a picture from anywhere: walk to where it is seen from, then step up.
       From next door the two are one movement, as they always were. */
    const visit = (h: Hung) => {
      const from = here ?? nearestNode()
      if (from === h.node || nodes[from]!.links.includes(h.node)) {
        if (from !== h.node && (history.length === 0 || history[history.length - 1] !== from)) history.push(from)
        here = h.node
        cb.current.onArrive?.(h.node, history.length > 0)
        focusOn(h)
        return
      }
      travel(route(from, h.node), () => focusOn(h))
    }

    const exitFocus = () => {
      if (!focused) return
      const node = nodes[focused.node]!
      const at = focused.node
      focused = null
      cb.current.onFocus(null)
      walkTo(node.x, node.z, node.yaw, node.pitch, 700, () => arrive(at))
    }
    const goCentre = () => travel(route(here ?? nearestNode(), 0))
    const back = () => {
      const to = history.pop()
      if (to === undefined) return
      travel(route(here ?? nearestNode(), to), undefined, false)
    }
    const travelTo = (stop: number) => {
      if (stop < 0 || stop >= nodes.length) return
      travel(route(here ?? nearestNode(), stop))
    }
    const show = (key: string) => {
      const h = hung.find((x) => x.exhibit.key === key)
      if (!h) return false
      visit(h)
      return true
    }
    cb.current.onReady?.({
      exitFocus, goCentre, back, travelTo, show,
      stops: () => nodes.map((n) => ({ label: n.label, area: n.area, x: n.x, z: n.z, links: [...n.links] })),
    })

    /* The arrival: down through the skylight into the middle of the floor —
       and on to the picture somebody asked for, if they did. */
    camera.position.set(0, EYE + 6.4, 0.01)
    glide = {
      from: camera.position.clone(), to: new THREE.Vector3(0, EYE, 0),
      fromYaw: 0, toYaw: 0, fromPitch: -0.85, toPitch: REST_PITCH,
      t0: performance.now(), ms: ENTRY_MS, entry: true,
      done: () => {
        arrive(0)
        const wanted = startRef.current
        if (wanted) show(wanted)
      },
    }
    pitch = -0.85

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let frame = 0
    let lastYaw = NaN

    const draw = () => {
      frame = 0
      if (disposed) return
      let fov = FOV
      if (glide) {
        const k = Math.min(1, (performance.now() - glide.t0) / glide.ms)
        const e = glide.entry ? easeOut(k) : easeInOut(k)
        camera.position.lerpVectors(glide.from, glide.to, e)
        yaw = glide.fromYaw + (glide.toYaw - glide.fromYaw) * e
        pitch = glide.fromPitch + (glide.toPitch - glide.fromPitch) * e
        /* The lunge: narrow mid-stride, back to normal on arrival. */
        if (!glide.entry && glide.from.distanceTo(glide.to) > 1) fov = FOV - LUNGE_FOV * Math.sin(Math.PI * k)
        if (k >= 1) {
          const done = glide.done
          glide = null
          done?.()
        } else invalidate()
      }
      if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix() }
      camera.rotation.set(pitch, yaw, 0, 'YXZ')
      renderer.render(scene, camera)
      if (yaw !== lastYaw) { lastYaw = yaw; cb.current.onHeading?.(yaw) }
    }
    function invalidate() { if (!frame && !disposed) frame = requestAnimationFrame(draw) }

    /* ---- pointer ---- */
    const el = renderer.domElement
    let dragging = false
    let lastX = 0
    let lastY = 0
    let travelled = 0
    let hovered: THREE.Mesh | null = null

    const pick = (ev: PointerEvent, targets: THREE.Object3D[]) => {
      const r = el.getBoundingClientRect()
      pointer.x = ((ev.clientX - r.left) / r.width) * 2 - 1
      pointer.y = -((ev.clientY - r.top) / r.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      return raycaster.intersectObjects(targets, false)
    }
    const panels = hung.map((h) => h.panel)

    const setHover = (m: THREE.Mesh | null) => {
      if (hovered === m) return
      if (hovered) (hovered.material as THREE.MeshBasicMaterial).opacity = 0.92
      hovered = m
      if (hovered) (hovered.material as THREE.MeshBasicMaterial).opacity = 1
      invalidate()
    }

    const onDown = (ev: PointerEvent) => {
      dragging = true
      travelled = 0
      lastX = ev.clientX
      lastY = ev.clientY
      try { el.setPointerCapture(ev.pointerId) } catch { /* turn without capture */ }
    }
    const onMove = (ev: PointerEvent) => {
      if (dragging) {
        const dx = ev.clientX - lastX
        const dy = ev.clientY - lastY
        lastX = ev.clientX
        lastY = ev.clientY
        travelled += Math.abs(dx) + Math.abs(dy)
        if (travelled <= TAP_SLOP) return
        /* Looking around cancels a walk: the person has taken over. Wherever
           they stopped, they are standing at the nearest place. */
        if (glide && !glide.entry) {
          glide = null
          if (!focused) arrive(nearestNode())
        }
        yaw -= dx * 0.0032
        pitch = Math.max(-0.7, Math.min(0.55, pitch - dy * 0.0028))
        invalidate()
        return
      }
      if (ev.pointerType !== 'mouse') return
      const chev = pick(ev, chevrons.children)[0]
      setHover(chev ? chev.object as THREE.Mesh : null)
      el.style.cursor = chev || pick(ev, panels).length > 0 || pick(ev, [floor]).length > 0 ? 'pointer' : 'grab'
    }
    const onUp = (ev: PointerEvent) => {
      dragging = false
      try { el.releasePointerCapture?.(ev.pointerId) } catch { /* already released */ }
      if (travelled > TAP_SLOP || ev.type === 'pointercancel') return
      if (glide?.entry) return

      /* A chevron first: it lies on the floor, and is the thing being aimed at. */
      const chev = pick(ev, chevrons.children)[0]
      if (chev) {
        const to = chevronTo.get(chev.object)
        if (to !== undefined) travel([to])
        return
      }

      const hitPanel = pick(ev, panels)[0]
      if (hitPanel) {
        const h = hungOf.get(hitPanel.object)
        if (h && h !== focused) visit(h)
        return
      }

      /*
        TAP THE FLOOR, WALK TO THE CONNECTED PLACE NEAREST THE TAP.

        A floor marker seen from across a room is fifteen pixels tall, so the
        FLOOR is the target and the chevrons are the signposts — but a tap
        only ever goes somewhere connected to where you stand, so it can never
        walk you through a wall.
      */
      const hitFloor = pick(ev, [floor])[0]
      if (!hitFloor) return
      const at = hitFloor.point
      const from = here ?? nearestNode()
      let best = from
      let bestD = (nodes[from]!.x - at.x) ** 2 + (nodes[from]!.z - at.z) ** 2
      for (const candidate of nodes[from]!.links) {
        const n = nodes[candidate]!
        const d = (n.x - at.x) ** 2 + (n.z - at.z) ** 2
        if (d < bestD) { bestD = d; best = candidate }
      }
      if (focused) { exitFocus(); return }
      /* Already standing there: a tap that would not move anybody is better
         spent doing nothing than replaying the walk. */
      if (best === from) return
      travel([best])
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    const onLeave = () => setHover(null)
    el.addEventListener('pointerleave', onLeave)

    /* Safari's own pinch-to-zoom would scale the whole page under a finger
       that meant to look around. */
    const noGesture = (e: Event) => e.preventDefault()
    host.addEventListener('gesturestart', noGesture)

    /*
      A LOST CONTEXT is an iPad reclaiming GPU memory — a backgrounded tab, a
      heavy app beside it. The building cannot draw until it is rebuilt, so
      the screen outside is told and offers to.
    */
    const onLost = (e: Event) => {
      e.preventDefault()
      cb.current.onFailure?.('lost')
    }
    el.addEventListener('webglcontextlost', onLost)

    /*
      Arrow keys, for a desk: left and right turn on the spot; up walks along
      the connection most nearly ahead, down along the one most nearly behind —
      Street View's own keys.
    */
    const onKey = (ev: KeyboardEvent) => {
      if (ev.target instanceof Element && ev.target.closest('input, textarea, select')) return
      if (ev.key === 'Escape' && focused) { exitFocus(); ev.preventDefault(); return }
      if (ev.key === 'ArrowLeft' || ev.key === 'a') { yaw += 0.16; glide = null; invalidate(); ev.preventDefault(); return }
      if (ev.key === 'ArrowRight' || ev.key === 'd') { yaw -= 0.16; glide = null; invalidate(); ev.preventDefault(); return }
      const ahead = ev.key === 'ArrowUp' || ev.key === 'w'
      const behind = ev.key === 'ArrowDown' || ev.key === 's'
      if (!ahead && !behind) return
      ev.preventDefault()
      if (glide || focused) return
      const from = here ?? nearestNode()
      const fx = -Math.sin(yaw) * (ahead ? 1 : -1)
      const fz = -Math.cos(yaw) * (ahead ? 1 : -1)
      let best = -1
      let bestDot = 0.35
      for (const to of nodes[from]!.links) {
        const n = nodes[to]!
        const dx = n.x - nodes[from]!.x
        const dz = n.z - nodes[from]!.z
        const len = Math.hypot(dx, dz) || 1
        const dot = (dx * fx + dz * fz) / len
        if (dot > bestDot) { bestDot = dot; best = to }
      }
      if (best >= 0) travel([best])
    }
    window.addEventListener('keydown', onKey)

    const ro = new ResizeObserver(() => {
      const w = host.clientWidth
      const h = host.clientHeight
      if (!w || !h) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
      invalidate()
    })
    ro.observe(host)

    invalidate()

    return () => {
      disposed = true
      if (frame) cancelAnimationFrame(frame)
      ro.disconnect()
      window.removeEventListener('keydown', onKey)
      host.removeEventListener('gesturestart', noGesture)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('webglcontextlost', onLost)
      showChevrons(null)
      for (const t of textures) t.dispose()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      el.remove()
    }
    /* Rebuilt when the catalogue changes, because a new mockup is a new room —
       and when the AI renders arrive, because each one is a new picture. */
  }, [version, renders])

  return <div className="shw__canvas" ref={mount} />
}
