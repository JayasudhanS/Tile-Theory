import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { MODULES, type StudioModule } from '../data/modules'
import { repository } from '../data/repository'
import { tileFaceUri } from './TileImage'
import './ShowroomScene.css'

/*
  iMETA — THE ROTUNDA.

  A cylindrical room. You stand in the middle of it and every module of HYBRID
  is a turn away, on a screen the size of a television, curved around you. Step
  toward one to read it, touch it to open it.

  WHY ROUND BEATS THE HALL IT REPLACED. In a corridor half the exhibits are
  behind you and the far ones are a walk away; the room has a front and a back
  and most of it is wasted. In a rotunda nothing is behind you that a turn does
  not fix, every screen is the same distance, and the centre is a real place to
  stand rather than a corridor to walk down. It is also the shape a showroom
  actually wants: one person, turning, showing.

  IT IS NOT A PANORAMA. A panorama is a photograph of a real room — the 360°
  viewer's job at /panorama, and TTMockup's 360° switch. This is built: geometry
  and light, no shoot, works offline, cannot be empty.

  ── HOW IT LOOKS EXPENSIVE WITHOUT BEING EXPENSIVE ─────────────────────────

  · REFLECTIONS are not a render pass. Each screen is drawn a second time,
    mirrored through the floor plane, under a translucent floor. A real
    Reflector re-renders the whole scene into a target; this is one extra draw
    per screen.
  · BLOOM is not post-processing. One shared radial-gradient texture on an
    additive quad behind each screen, tinted per material — the colour is free.
  · THE LIGHT SHAFT under the oculus is an open cone with additive blending, not
    volumetrics.
  · TONE MAPPING does the cinematic work — ACES filmic, exposure lifted — while
    the screens opt out of it, so they stay as bright as screens really are
    against a dim room.
  · RENDER ON DEMAND. No permanent loop; a frame is scheduled only when
    something changed. Standing still costs nothing.
  · No shadow maps. Lambert, not Standard. Shared geometry throughout.
  · Raycasting on pointer events only, against a short list — never per frame.
  · Everything disposed on unmount, including the WebGL context.
*/

/* ------------------------------------------------------------- the rotunda */

const R_WALL = 13.6           // the drum
const ROOM_H = 9
const EYE = 1.62

const SCREEN_W = 6.2
const SCREEN_H = 3.49         // 16:9
const SCREEN_R = R_WALL - 0.7 // how far out the screens hang
const SCREEN_Y = 3.5

const STAND_R = 6.4           // the ring of places to stand
const WALK_LIMIT = R_WALL - 2.4

const GLIDE_MS = 820
const ENTRY_MS = 1600
const TAP_SLOP = 7

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

/* ------------------------------------------------------------- textures */

/* One radial falloff, shared by every glow and every floor pool. */
function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.35, 'rgba(255,255,255,.42)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/*
  A module, drawn as the SCREEN IS SHOWING IT — dark interface, studio colour,
  the live count, and real tiles from the catalogue. This is a display wall in a
  modern showroom, so it should look like the application it opens.
*/
function drawScreen(m: StudioModule, faces: HTMLImageElement[]): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 576
  const g = c.getContext('2d')!
  const dim = !m.available

  g.fillStyle = '#070E0D'
  g.fillRect(0, 0, c.width, c.height)
  const wash = g.createLinearGradient(0, 0, c.width * 0.9, c.height)
  wash.addColorStop(0, hexA(m.accent, dim ? 0.06 : 0.20))
  wash.addColorStop(0.55, 'rgba(7,14,13,0)')
  g.fillStyle = wash
  g.fillRect(0, 0, c.width, c.height)

  /* Tiles as a materials rail on the right. */
  const railX = 560
  const cw = 138
  const ch = 138
  for (let i = 0; i < 6; i++) {
    const x = railX + (i % 3) * (cw + 12)
    const y = 132 + Math.floor(i / 3) * (ch + 12)
    const img = faces[i]
    if (img) {
      g.save()
      g.globalAlpha = dim ? 0.22 : 1
      g.drawImage(img, x, y, cw, ch)
      g.restore()
    } else {
      g.fillStyle = 'rgba(255,255,255,.05)'
      g.fillRect(x, y, cw, ch)
    }
    g.strokeStyle = 'rgba(255,255,255,.10)'
    g.lineWidth = 1
    g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1)
  }

  g.fillStyle = dim ? 'rgba(255,255,255,.34)' : '#F2F5F3'
  g.font = '300 82px Georgia, "Times New Roman", serif'
  g.textBaseline = 'alphabetic'
  g.fillText(m.name, 74, 214)

  g.fillStyle = dim ? 'rgba(255,255,255,.14)' : m.accent
  g.fillRect(76, 240, 132, 4)

  g.fillStyle = dim ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.62)'
  g.font = '600 21px system-ui, sans-serif'
  g.letterSpacing = '3px'
  g.fillText(m.studio.toUpperCase(), 76, 288)

  g.letterSpacing = '0px'
  g.fillStyle = dim ? 'rgba(255,255,255,.3)' : m.accent
  g.font = '500 30px system-ui, sans-serif'
  g.fillText(dim ? 'PENDING' : m.count(), 76, 372)

  if (dim && m.pending) {
    g.fillStyle = 'rgba(255,255,255,.26)'
    g.font = '400 19px system-ui, sans-serif'
    wrapText(g, m.pending, 76, 412, 420, 26)
  }

  g.fillStyle = 'rgba(255,255,255,.18)'
  g.font = '600 17px system-ui, sans-serif'
  g.letterSpacing = '7px'
  g.fillText('TILE THEORY', 76, c.height - 46)
  g.letterSpacing = '0px'

  g.strokeStyle = 'rgba(255,255,255,.09)'
  g.lineWidth = 2
  g.strokeRect(1, 1, c.width - 2, c.height - 2)
  return c
}

/*
  THE FLOOR INLAY — rings, and no words.

  The house name started here, and standing in the centre of a rotunda means
  standing ON the middle of its floor: the wordmark filled the screen sideways
  and upside down and could not be read at all. Floor text you are stood on is
  never legible, so the floor keeps the geometry and the name moved to the
  frieze, which is where a round building has always carried it.
*/
function drawMedallion(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const g = c.getContext('2d')!
  const mid = 512

  g.clearRect(0, 0, c.width, c.height)

  const pool = g.createRadialGradient(mid, mid, 40, mid, mid, mid)
  pool.addColorStop(0, 'rgba(232,184,50,.16)')
  pool.addColorStop(0.62, 'rgba(232,184,50,.05)')
  pool.addColorStop(1, 'rgba(232,184,50,0)')
  g.fillStyle = pool
  g.beginPath()
  g.arc(mid, mid, mid, 0, Math.PI * 2)
  g.fill()

  for (const [r, a, w] of [[470, 0.5, 5], [432, 0.22, 2], [300, 0.3, 2], [128, 0.4, 3]] as const) {
    g.beginPath()
    g.arc(mid, mid, r, 0, Math.PI * 2)
    g.strokeStyle = `rgba(232,184,50,${a})`
    g.lineWidth = w
    g.stroke()
  }

  /* Sixteen radial ticks, so the inlay reads as set out rather than drawn. */
  g.strokeStyle = 'rgba(232,184,50,.22)'
  g.lineWidth = 2
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    g.beginPath()
    g.moveTo(mid + Math.cos(a) * 306, mid + Math.sin(a) * 306)
    g.lineTo(mid + Math.cos(a) * 428, mid + Math.sin(a) * 428)
    g.stroke()
  }
  return c
}

/*
  THE FRIEZE — the house name, banded round the drum above the screens.

  One tile of text, repeated around the cylinder. The repeat is NEGATIVE
  because the drum is drawn BackSide: seen from inside, a texture is mirrored,
  and a mirrored wordmark is worse than none.
*/
function drawFrieze(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 96
  const g = c.getContext('2d')!
  g.clearRect(0, 0, c.width, c.height)

  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = 'rgba(244,247,245,.82)'
  g.font = '300 46px Georgia, "Times New Roman", serif'
  g.letterSpacing = '14px'
  g.fillText('TILE THEORY', 250, 50)

  g.fillStyle = 'rgba(232,184,50,.85)'
  g.font = '400 40px system-ui, sans-serif'
  g.letterSpacing = '0px'
  g.fillText('·', 430, 46)

  g.fillStyle = 'rgba(255,255,255,.38)'
  g.font = '500 21px system-ui, sans-serif'
  g.letterSpacing = '9px'
  g.fillText('THE DIGITAL TILE EXPERIENCE CENTRE', 730, 50)
  g.letterSpacing = '0px'
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  return c
}

function wrapText(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lh: number) {
  let line = ''
  let ly = y
  for (const word of text.split(' ')) {
    const test = line ? line + ' ' + word : word
    if (g.measureText(test).width > max && line) {
      g.fillText(line, x, ly); line = word; ly += lh
    } else line = test
  }
  if (line) g.fillText(line, x, ly)
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.replace('#', ''), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/* ------------------------------------------------------------ the component */

export function ShowroomScene({ onOpen }: { onOpen: (module: StudioModule) => void }) {
  const mount = useRef<HTMLDivElement>(null)
  const open = useRef(onOpen)
  open.current = onOpen

  useEffect(() => {
    const host = mount.current
    if (!host) return

    /*
      EVERY MODULE BUT THIS ONE.

      A room does not contain a door to itself. Standing in iMeta and being
      offered a screen that opens iMeta is a loop, and it cost a bay that a real
      studio could have had.

      The order is the registry's, which puts the unbuilt studios last — and the
      arrangement below centres the built ones on the way you come in, so the
      two PENDING screens end up behind you rather than beside iPanel.
    */
    const modules = MODULES.filter((m) => m.id !== 'imeta')
    const built = modules.filter((m) => m.available).length

    /* ---- renderer ---- */
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const renderer = new THREE.WebGLRenderer({
      antialias: dpr < 1.5,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(dpr)
    renderer.setSize(host.clientWidth, host.clientHeight)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.18
    renderer.setClearColor(0x0F1214)
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.fog = new THREE.FogExp2(0x0F1214, 0.010)

    const camera = new THREE.PerspectiveCamera(64, host.clientWidth / host.clientHeight, 0.1, 140)

    const disposables: { dispose(): void }[] = []
    const track = <T extends { dispose(): void }>(x: T): T => { disposables.push(x); return x }

    const plane = track(new THREE.PlaneGeometry(1, 1))
    const glowTex = track(glowTexture())

    /* ---- light ---- */
    scene.add(new THREE.AmbientLight(0xC8DCE8, 1.5))
    const key = new THREE.DirectionalLight(0xDCEAF4, 0.7)
    key.position.set(0, 16, 0)
    scene.add(key)

    /*
      ---- the drum ----

      WARM CREAM PLASTER, drawn from the real showroom in the reference film
      (REFERENCE.md §8, clearly at 5:20): a curved freestanding plaster wall in
      cream, a dark polished concrete floor, and warm uplighters at its base
      throwing oval pools up it. The room was a dark teal box before, which is
      HYBRID's interface palette, not the palette of the place this is a
      model of.

      The LIGHTING stays ours — per-studio accent glows, filmic tone mapping,
      the reflections — because that is what makes the screens read as the
      brightest thing in the room. Warm walls under our own light is the
      combination the owner asked for.
    */
    const drumGeo = track(new THREE.CylinderGeometry(R_WALL, R_WALL, ROOM_H, 72, 1, true))
    const drumMat = track(new THREE.MeshLambertMaterial({ color: 0x33373A, side: THREE.BackSide }))
    const drum = new THREE.Mesh(drumGeo, drumMat)
    drum.position.y = ROOM_H / 2
    scene.add(drum)

    const discGeoBig = track(new THREE.CircleGeometry(R_WALL, 72))

    /* A soft cream soffit, as the real room has, rather than a black lid. */
    const ceilMat = track(new THREE.MeshLambertMaterial({ color: 0x14171A, side: THREE.DoubleSide }))
    const ceil = new THREE.Mesh(discGeoBig, ceilMat)
    ceil.rotation.x = Math.PI / 2
    ceil.position.y = ROOM_H
    scene.add(ceil)

    /*
      THE MIRROR FLOOR. Drawn last and half-transparent, with every screen's
      mirrored twin underneath. That is the whole reflection.
    */
    /* Dark polished concrete, as the real floor is. */
    const floorMat = track(new THREE.MeshLambertMaterial({
      color: 0x2E3134, transparent: true, opacity: 0.86,
    }))
    const floor = new THREE.Mesh(discGeoBig, floorMat)
    floor.rotation.x = -Math.PI / 2
    floor.renderOrder = 2
    scene.add(floor)

    /* ---- the oculus, and the shaft of light under it ---- */
    const oculusGeo = track(new THREE.CircleGeometry(3.1, 48))
    const oculusMat = track(new THREE.MeshBasicMaterial({
      color: 0xEAF4FA, toneMapped: false, side: THREE.DoubleSide,
    }))
    const oculus = new THREE.Mesh(oculusGeo, oculusMat)
    oculus.rotation.x = Math.PI / 2
    oculus.position.y = ROOM_H - 0.02
    scene.add(oculus)

    /* An open cone, additively blended: a light shaft without volumetrics. */
    const shaftGeo = track(new THREE.CylinderGeometry(3.1, 6.2, ROOM_H, 40, 1, true))
    const shaftMat = track(new THREE.MeshBasicMaterial({
      color: 0xBFD8E6, transparent: true, opacity: 0.045,
      blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false,
    }))
    const shaft = new THREE.Mesh(shaftGeo, shaftMat)
    shaft.position.y = ROOM_H / 2
    shaft.renderOrder = 6
    scene.add(shaft)

    /* A luminous ring around the oculus, and its halo. */
    const ringGeo = track(new THREE.RingGeometry(3.15, 3.5, 64))
    const ringMat = track(new THREE.MeshBasicMaterial({
      color: 0xEAF4FA, toneMapped: false, side: THREE.DoubleSide,
    }))
    const ring = new THREE.Mesh(ringGeo, ringMat)
    ring.rotation.x = Math.PI / 2
    ring.position.y = ROOM_H - 0.05
    scene.add(ring)

    const ringHalo = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
      map: glowTex, color: 0x9FC6DC, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.5,
    })))
    ringHalo.rotation.x = Math.PI / 2
    ringHalo.scale.set(16, 16, 1)
    ringHalo.position.y = ROOM_H - 0.4
    scene.add(ringHalo)

    /*
      ---- THE UPLIGHTERS ----

      The signature of the real room, and the thing a continuous cove strip got
      wrong. There is no glowing band round the wall there: there are DISCRETE
      floor uplighters throwing separate warm ovals up the plaster, with dark
      wall between them. That rhythm — light, gap, light — is most of what makes
      the space read as a room rather than as a lit cylinder.

      Sixteen of them: a warm pool on the wall, a small pool on the floor at its
      foot, and one real light so the wall nearby actually brightens.
    */
    /*
      ---- BACKLIT DISPLAY BAYS ----

      Between every pair of screens stands a tall lit recess, which is what the
      real iMeta showroom puts between its displays: bright vertical panels of
      tile, lit from within, against dark surfaces. In the tour they read as
      glowing white rectangles down both sides of the room and they are most of
      what gives the space its contrast.

      This replaces the warm uplighter cones of the previous pass, which were
      drawn from the WRONG ROOM — the Decode Corner demo space in
      `Sample Video hybrid.mp4`, a warm plaster room with floor cans. iMeta is
      a different showroom entirely.
    */
    /*
      HALFWAY BETWEEN THE SCREENS, derived from the SAME formula they use.

      Spacing them independently as `i/8 · 2π + π/8` put every bay exactly
      behind a screen: with eight modules the two series land on identical
      angles, so the lit panels were hidden and the wall between them stayed
      dark — the opposite of the intended rhythm. Sharing the screens' base and
      adding half a step guarantees they interleave for any module count.
    */
    const STEP = (Math.PI * 2) / modules.length
    const BAYS = modules.length
    for (let i = 0; i < BAYS; i++) {
      const a = Math.PI + (i - (built - 1) / 2 + 0.5) * STEP
      const sx = Math.sin(a)
      const sz = Math.cos(a)

      /* The lit panel itself — a bright slab set against the wall. */
      const bay = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        color: 0xE9F0F4, toneMapped: false,
      })))
      bay.scale.set(1.5, 3.4, 1)
      bay.position.set(sx * (R_WALL - 0.08), 2.0, sz * (R_WALL - 0.08))
      bay.rotation.y = a + Math.PI
      scene.add(bay)

      /* Its spill onto the surrounding wall. */
      const halo = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: glowTex, color: 0xBFD8E6, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        opacity: 0.45,
      })))
      halo.scale.set(5.2, 7.4, 1)
      halo.position.set(sx * (R_WALL - 0.16), 2.2, sz * (R_WALL - 0.16))
      halo.rotation.y = a + Math.PI
      scene.add(halo)

      /* And onto the polished floor in front of it. */
      const spill = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: glowTex, color: 0xAFCBDC, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        opacity: 0.3,
      })))
      spill.rotation.x = -Math.PI / 2
      spill.scale.set(5.5, 5.5, 1)
      spill.position.set(sx * (R_WALL - 1.6), 0.02, sz * (R_WALL - 1.6))
      spill.renderOrder = 4
      scene.add(spill)

      const lamp = new THREE.PointLight(0xCFE3F0, 16, 13, 2)
      lamp.position.set(sx * (R_WALL - 1.4), 2.2, sz * (R_WALL - 1.4))
      scene.add(lamp)
    }

    /*
      ---- THE CEILING LIGHT RUNS ----

      The signature of the reference space: recessed LINEAR strips set into a
      dark ceiling in an angular geometry, not a soft cove. Translated to a
      round room they become spokes running from the oculus out to the wall,
      which keeps the straight-line language and suits the plan.
    */
    const SPOKES = 8
    for (let i = 0; i < SPOKES; i++) {
      const a = (i / SPOKES) * Math.PI * 2
      const run = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        color: 0xEAF4FA, toneMapped: false,
      })))
      run.rotation.x = Math.PI / 2
      run.rotation.z = -a
      run.scale.set(0.3, R_WALL - 4.2, 1)
      run.position.set(
        Math.sin(a) * (R_WALL / 2 + 1.4), ROOM_H - 0.04, Math.cos(a) * (R_WALL / 2 + 1.4),
      )
      scene.add(run)

      /* A soft bloom under each run so the ceiling reads as lit, not painted. */
      const bloom = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: glowTex, color: 0x9FC6DC, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        opacity: 0.3,
      })))
      bloom.rotation.x = Math.PI / 2
      bloom.rotation.z = -a
      bloom.scale.set(3.4, R_WALL - 3, 1)
      bloom.position.set(
        Math.sin(a) * (R_WALL / 2 + 1.4), ROOM_H - 0.5, Math.cos(a) * (R_WALL / 2 + 1.4),
      )
      scene.add(bloom)
    }

    /* ---- the medallion in the floor ---- */
    const medTex = track(new THREE.CanvasTexture(drawMedallion()))
    medTex.colorSpace = THREE.SRGBColorSpace
    const medMat = track(new THREE.MeshBasicMaterial({
      map: medTex, transparent: true, depthWrite: false, toneMapped: false,
    }))
    const medallion = new THREE.Mesh(plane, medMat)
    medallion.rotation.x = -Math.PI / 2
    medallion.scale.set(15, 15, 1)
    medallion.position.y = 0.02
    medallion.renderOrder = 3
    scene.add(medallion)

    /* ---- the frieze, banded round the drum above the screens ---- */
    const friezeTex = track(new THREE.CanvasTexture(drawFrieze()))
    friezeTex.colorSpace = THREE.SRGBColorSpace
    friezeTex.wrapS = THREE.RepeatWrapping
    /* Negative x, offset 1: un-mirrors the tile for the BackSide drum. */
    friezeTex.repeat.set(-4, 1)
    friezeTex.offset.x = 1
    const friezeGeo = track(new THREE.CylinderGeometry(R_WALL - 0.1, R_WALL - 0.1, 1.05, 72, 1, true))
    const friezeMat = track(new THREE.MeshBasicMaterial({
      map: friezeTex, side: THREE.BackSide, transparent: true, toneMapped: false,
    }))
    const frieze = new THREE.Mesh(friezeGeo, friezeMat)
    frieze.position.y = 6.5
    scene.add(frieze)

    /* ---- the screens, around the drum ---- */
    const frameGeo = track(new THREE.BoxGeometry(SCREEN_W + 0.34, SCREEN_H + 0.34, 0.16))
    const frameMat = track(new THREE.MeshLambertMaterial({ color: 0x080d0e }))
    const legGeo = track(new THREE.BoxGeometry(0.11, 1.9, 0.11))
    const castorGeo = track(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 10))

    const screens: THREE.Mesh[] = []
    const moduleOf = new Map<THREE.Object3D, StudioModule>()
    const textures: THREE.CanvasTexture[] = []
    const stands: { x: number; z: number }[] = [{ x: 0, z: 0 }]

    modules.forEach((m, i) => {
      /*
        Evenly around the circle, rotated so the MIDDLE OF THE BUILT STUDIOS
        faces the way you come in. Placing bay 0 straight ahead instead put the
        two unfinished ones immediately to the right of iPanel, which is the
        first thing a client would have seen after the room they were shown.
      */
      const theta = Math.PI + (i - (built - 1) / 2) * (Math.PI * 2 / modules.length)

      const sx = Math.sin(theta)
      const sz = Math.cos(theta)

      const group = new THREE.Group()
      group.position.set(sx * SCREEN_R, 0, sz * SCREEN_R)
      /*
        FACING THE CENTRE. A plane's normal is +z and rotY maps it to
        (sin, 0, cos); a screen at angle θ must point back at the origin, whose
        normal is (−sin θ, 0, −cos θ) — so rotY is θ + π. Getting this backwards
        turns every screen to face the wall, and MeshBasicMaterial is
        single-sided, so the room renders with nothing in it.
      */
      group.rotation.y = theta + Math.PI
      scene.add(group)

      /*
        A ROLLING STAND, which is what the screens in the real showroom stand
        on: two uprights, a foot bar at the floor, a shelf between them at
        waist height, and castors. Two thin floating legs read as a shop
        fitting; this reads as the thing in the photograph.
      */
      for (const dx of [-1.15, 1.15]) {
        const upright = new THREE.Mesh(legGeo, frameMat)
        upright.position.set(dx, 0.95, -0.07)
        group.add(upright)

        /* A foot bar across the floor at each upright… */
        const foot = new THREE.Mesh(plane, frameMat)
        foot.rotation.x = -Math.PI / 2
        foot.scale.set(0.22, 1.5, 1)
        foot.position.set(dx, 0.045, -0.07)
        group.add(foot)

        /* …on castors, which is what makes it a stand somebody wheels into
           position rather than a fixture bolted to the floor. */
        for (const dz of [-0.62, 0.52]) {
          const castor = new THREE.Mesh(castorGeo, frameMat)
          castor.rotation.z = Math.PI / 2
          castor.position.set(dx, 0.055, dz)
          group.add(castor)
        }
      }

      /* The shelf — small, and the detail that makes the stand recognisable. */
      const shelf = new THREE.Mesh(plane, frameMat)
      shelf.rotation.x = -Math.PI / 2
      shelf.scale.set(2.5, 0.85, 1)
      shelf.position.set(0, 0.92, -0.07)
      group.add(shelf)

      const frame = new THREE.Mesh(frameGeo, frameMat)
      frame.position.set(0, SCREEN_Y, -0.09)
      group.add(frame)

      const canvas = drawScreen(m, [])
      const tex = new THREE.CanvasTexture(canvas)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
      textures.push(tex)

      /* toneMapped: false — a screen is a light source, not a lit surface. */
      const screen = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: tex, toneMapped: false,
      })))
      screen.scale.set(SCREEN_W, SCREEN_H, 1)
      screen.position.set(0, SCREEN_Y, 0)
      group.add(screen)
      screens.push(screen)
      moduleOf.set(screen, m)

      const halo = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: glowTex, color: new THREE.Color(m.accent), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        opacity: m.available ? 0.6 : 0.15,
      })))
      halo.scale.set(SCREEN_W * 2.4, SCREEN_H * 2.8, 1)
      halo.position.set(0, SCREEN_Y, -0.2)
      group.add(halo)

      const bar = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        color: new THREE.Color(m.accent), toneMapped: false,
        transparent: true, opacity: m.available ? 1 : 0.25,
      })))
      bar.scale.set(SCREEN_W + 0.34, 0.08, 1)
      bar.position.set(0, SCREEN_Y - SCREEN_H / 2 - 0.28, 0.02)
      group.add(bar)

      /* The mirrored twin, under the translucent floor. */
      const mirror = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: tex, toneMapped: false, transparent: true, opacity: 0.38,
        side: THREE.DoubleSide, depthWrite: false,
      })))
      mirror.scale.set(SCREEN_W, -SCREEN_H, 1)
      mirror.position.set(0, -SCREEN_Y, 0)
      mirror.renderOrder = 1
      group.add(mirror)

      /* That studio's colour, pooled on the floor in front of its screen. */
      const pool = new THREE.Mesh(plane, track(new THREE.MeshBasicMaterial({
        map: glowTex, color: new THREE.Color(m.accent), transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        opacity: m.available ? 0.5 : 0.12,
      })))
      pool.rotation.x = -Math.PI / 2
      pool.scale.set(10, 10, 1)
      pool.position.set(sx * (SCREEN_R - 1.5), 0.02, sz * (SCREEN_R - 1.5))
      pool.renderOrder = 4
      scene.add(pool)

      const lamp = new THREE.PointLight(new THREE.Color(m.accent), m.available ? 13 : 4, 14, 2)
      lamp.position.set(sx * (SCREEN_R - 2), ROOM_H - 2.6, sz * (SCREEN_R - 2))
      scene.add(lamp)

      /* A place to stand in front of it. */
      stands.push({ x: sx * STAND_R, z: sz * STAND_R })

      /* Tiles arrive after the screen does: six faces, one texture upload. */
      const products = repository.filter([], '').slice(i * 6, i * 6 + 6)
      if (products.length > 0) {
        let left = products.length
        const imgs: HTMLImageElement[] = []
        products.forEach((p, k) => {
          const img = new Image()
          img.crossOrigin = 'anonymous'
          const done = () => {
            if (--left > 0) return
            const next = drawScreen(m, imgs)
            const ctx = canvas.getContext('2d')!
            ctx.clearRect(0, 0, canvas.width, canvas.height)
            ctx.drawImage(next, 0, 0)
            tex.needsUpdate = true
            invalidate()
          }
          img.onload = () => { imgs[k] = img; done() }
          img.onerror = done
          img.src = tileFaceUri(p)
        })
      }
    })

    /* ---- where you can stand ---- */
    const standGeo = track(new THREE.RingGeometry(0.42, 0.62, 32))
    const standMat = track(new THREE.MeshBasicMaterial({
      color: 0xe8b832, transparent: true, opacity: 0.5,
      depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    }))
    const discs: THREE.Mesh[] = []
    for (const s of stands) {
      const d = new THREE.Mesh(standGeo, standMat)
      d.rotation.x = -Math.PI / 2
      d.position.set(s.x, 0.03, s.z)
      d.renderOrder = 5
      scene.add(d)
      discs.push(d)
    }

    /* ---- state ---- */
    let yaw = 0
    let pitch = -0.02
    let glide: { from: THREE.Vector3; to: THREE.Vector3; t0: number; ms: number } | null = null

    /* The arrival: down through the oculus to standing height in the centre.
       The only thing that animates on its own — a rotunda is otherwise still,
       which is also what keeps it free. */
    camera.position.set(0, EYE + 5.2, 2.6)
    glide = {
      from: camera.position.clone(),
      to: new THREE.Vector3(0, EYE, 0),
      t0: performance.now(),
      ms: ENTRY_MS,
    }

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()

    let frame = 0
    let disposed = false

    const draw = () => {
      frame = 0
      if (disposed) return
      if (glide) {
        const k = Math.min(1, (performance.now() - glide.t0) / glide.ms)
        const e = glide.ms === ENTRY_MS ? easeOut(k) : easeInOut(k)
        camera.position.lerpVectors(glide.from, glide.to, e)
        if (k >= 1) glide = null
        else invalidate()
      }
      camera.rotation.set(pitch, yaw, 0, 'YXZ')
      renderer.render(scene, camera)
    }
    function invalidate() { if (!frame && !disposed) frame = requestAnimationFrame(draw) }

    /* ---- pointer ---- */
    const el = renderer.domElement
    let dragging = false
    let lastX = 0
    let lastY = 0
    let travelled = 0

    const pick = (ev: PointerEvent, targets: THREE.Object3D[]) => {
      const r = el.getBoundingClientRect()
      pointer.x = ((ev.clientX - r.left) / r.width) * 2 - 1
      pointer.y = -((ev.clientY - r.top) / r.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      return raycaster.intersectObjects(targets, false)
    }

    const onDown = (ev: PointerEvent) => {
      dragging = true
      travelled = 0
      lastX = ev.clientX
      lastY = ev.clientY
      el.setPointerCapture(ev.pointerId)
    }
    const onMove = (ev: PointerEvent) => {
      if (dragging) {
        const dx = ev.clientX - lastX
        const dy = ev.clientY - lastY
        lastX = ev.clientX
        lastY = ev.clientY
        travelled += Math.abs(dx) + Math.abs(dy)
        yaw -= dx * 0.0032
        pitch = Math.max(-0.8, Math.min(0.62, pitch - dy * 0.0028))
        invalidate()
        return
      }
      el.style.cursor = pick(ev, screens).length > 0 ? 'pointer' : 'grab'
    }
    const onUp = (ev: PointerEvent) => {
      dragging = false
      el.releasePointerCapture?.(ev.pointerId)
      if (travelled > TAP_SLOP) return

      const hitScreen = pick(ev, screens)[0]
      if (hitScreen) {
        const m = moduleOf.get(hitScreen.object)
        if (m) open.current(m)
        return
      }
      const hitDisc = pick(ev, discs)[0]
      if (hitDisc) {
        glide = {
          from: camera.position.clone(),
          to: new THREE.Vector3(hitDisc.object.position.x, EYE, hitDisc.object.position.z),
          t0: performance.now(),
          ms: GLIDE_MS,
        }
        invalidate()
      }
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)

    const onKey = (ev: KeyboardEvent) => {
      const step = 1.25
      const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
      const r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
      let moved = false
      if (ev.key === 'ArrowUp' || ev.key === 'w') { camera.position.addScaledVector(f, step); moved = true }
      if (ev.key === 'ArrowDown' || ev.key === 's') { camera.position.addScaledVector(f, -step); moved = true }
      if (ev.key === 'ArrowLeft' || ev.key === 'a') { camera.position.addScaledVector(r, -step); moved = true }
      if (ev.key === 'ArrowRight' || ev.key === 'd') { camera.position.addScaledVector(r, step); moved = true }
      if (!moved) return
      ev.preventDefault()
      /* A round room clamps to a RADIUS, not to four walls. */
      const d = Math.hypot(camera.position.x, camera.position.z)
      if (d > WALK_LIMIT) {
        camera.position.x *= WALK_LIMIT / d
        camera.position.z *= WALK_LIMIT / d
      }
      camera.position.y = EYE
      glide = null
      invalidate()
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
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      for (const t of textures) t.dispose()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      el.remove()
    }
  }, [])

  return <div className="shw__canvas" ref={mount} />
}
