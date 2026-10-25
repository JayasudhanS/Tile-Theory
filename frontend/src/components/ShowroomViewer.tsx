import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { arrivalFacing, hotspotLabel, viewpoint, type Hotspot, type Viewpoint } from '../data/showroom'
import './ShowroomViewer.css'

/*
  THE ROOM, as Street View shows one.

  A 360° equirectangular photograph on the inside of a sphere, a camera at its
  centre, and arrows on the floor that take you to the next place to stand.
  The camera never leaves the centre — this is looking around and stepping
  between photographs, not free movement through a 3D model, and nothing
  here pretends otherwise.

  VIEWING ONLY. There is nothing in the room to pick: no surface is a
  target, a tap is either a drag (look) or an arrow (move). That is a
  deliberate absence, not a missing feature.

  ── THE STEP ───────────────────────────────────────────────────────────────

  Street View's move is a lunge and a dissolve: the view turns to the arrow
  and narrows, as if leaning in; the next photograph fades up over it already
  turned to face the way you are walking; the view widens again. Here the
  incoming sphere is rotated so that its arrival direction lands exactly where
  the camera is looking, so the dissolve never shows a jump — then the
  rotation is folded into the camera once the old sphere is gone.

  ── WHAT IT COSTS ──────────────────────────────────────────────────────────

  · RENDER ON DEMAND. No loop while nobody is touching it.
  · One panorama is ~29 MB of texture. The current place and the ones an arrow
    away are kept; anything further is released. The neighbours' FILES are
    fetched ahead (into the HTTP cache, at low priority), not decoded.
  · A device whose largest texture is smaller than the panorama gets a
    downscaled copy rather than a black sphere.
  · Everything disposed on unmount, including the WebGL context.
*/

/*
  HOW WIDE THE VIEW IS, set from the screen's shape rather than fixed. A fixed
  vertical angle is far too wide horizontally on a landscape screen, and the
  room bulges at the edges — the "standing in a ball" look. Street View aims
  at a natural horizontal angle and lets the vertical one follow; so does
  this, within limits that keep an upright phone from tunnel vision.
*/
const HFOV = 95
const VFOV_MIN = 52
const VFOV_MAX = 82
const baseFovFor = (aspect: number) => {
  const v = (2 * Math.atan(Math.tan((HFOV * Math.PI) / 360) / Math.max(0.3, aspect)) * 180) / Math.PI
  return Math.max(VFOV_MIN, Math.min(VFOV_MAX, v))
}
const FOV_MIN = 35
const FOV_MAX = 100
/* How far the view narrows when leaning in towards an arrow, as a share of the base. */
const LUNGE = 0.74
/*
  HOW FAR YOU MAY LOOK UP OR DOWN: until the edge of the view is just short of
  straight up or straight down. The poles are where an equirectangular picture
  is at its worst — every pixel of the bottom row is the same point, so a
  generated floor bunches into a swirl there, and the finishing eases it to a
  plain patch. Nobody needs to stand staring at their own feet to judge a tile,
  and with the limit tied to the field of view, zooming in still lets you look
  further down at the floor.
*/
const latLimit = (fovDeg: number) => Math.max(0.35, Math.PI / 2 - (fovDeg * Math.PI) / 360 - 0.1)
const TURN_MS = 420
const FADE_MS = 560
const TAP_SLOP = 6

export interface ViewerApi {
  zoom(by: number): void
  /** Try the last place asked for again, after a failed load. */
  retry(): void
  /** Which way the camera is looking now (0–1 round, latitude in radians). */
  getView(): { u: number; lat: number }
}

/** Arrive at this place looking this way — how a return restores the view. */
export interface ViewerLook { id: string; u: number; lat: number }

export interface ViewerStatus {
  /** Fetching a panorama: 0–1, or null when nothing is being fetched. */
  progress: number | null
  error: { kind: 'webgl' | 'lost' | 'asset'; message: string } | null
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
/** The short way round between two positions on the circle (0–1). */
const wrapDelta = (from: number, to: number) => ((to - from + 1.5) % 1) - 0.5

/** A direction from panorama coordinates — the inverse of how the sphere is textured. */
function direction(u: number, lat: number, out = new THREE.Vector3()) {
  const phi = u * Math.PI * 2
  return out.set(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat))
}

/*
  A FLOOR ARROW TO ANOTHER ROOM OF THE SAME CATEGORY — the room queue's
  previous and next (screens/VirtualShowroom.tsx). Drawn, stepped through and
  preloaded exactly like the place's own arrows, but only while standing at
  `from`, so it never shows over the wrong panorama mid-dissolve.
*/
export interface QueueSpot {
  from: string
  to: string
  u: number
  v: number
  kind: 'prev' | 'next'
  /** "Next bathroom". */
  title: string
  /** The room it leads to. */
  name: string
}

export function ShowroomViewer({ viewId, look, queue, onGo, onReady, onStatus, onArrive }: {
  viewId: string
  queue?: QueueSpot[]
  /** Face this way on arriving at `look.id`, instead of the usual onward direction. */
  look?: ViewerLook | null
  /** An arrow was tapped. The page decides — the address is the source of truth. */
  onGo: (to: string) => void
  onReady?: (api: ViewerApi) => void
  onStatus?: (status: ViewerStatus) => void
  /** The dissolve finished and this place is now on screen. */
  onArrive?: (id: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<string | null>(null)
  const hotRefs = useRef(new Map<number, HTMLButtonElement>())
  /* True once a press has travelled far enough to be a look, not a tap — so
     a drag that happens to start on an arrow turns the view instead of
     walking through it. */
  const dragged = useRef(false)
  const engine = useRef<{
    goTo: (id: string) => void
    redraw: () => void
    rewarm: () => void
  } | null>(null)
  const cb = useRef({ onGo, onReady, onStatus, onArrive, look, queue })
  cb.current = { onGo, onReady, onStatus, onArrive, look, queue }
  /* Every arrow at a place: its own, then the room queue's. */
  const spots = (at: Viewpoint): (Hotspot | QueueSpot)[] =>
    [...at.hotspots, ...(cb.current.queue ?? []).filter((q) => q.from === at.id)]

  /* ------------------------------------------------------------- engine */

  useEffect(() => {
    const el = host.current
    if (!el) return
    const status: ViewerStatus = { progress: null, error: null }
    const report = (patch: Partial<ViewerStatus>) => {
      Object.assign(status, patch)
      cb.current.onStatus?.({ ...status })
    }

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
    } catch {
      report({ error: { kind: 'webgl', message: 'This browser could not start 3D graphics, so the 360° rooms cannot be shown here.' } })
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(el.clientWidth, el.clientHeight, false)
    el.appendChild(renderer.domElement)
    const maxTex = renderer.capabilities.maxTextureSize

    const scene = new THREE.Scene()
    let base = baseFovFor(el.clientWidth / Math.max(1, el.clientHeight))
    const camera = new THREE.PerspectiveCamera(base, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 1100)

    const geometry = new THREE.SphereGeometry(500, 96, 64)
    geometry.scale(-1, 1, 1)
    /* Two spheres: the place you are in, and the one dissolving in over it. */
    const make = (order: number) => {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, opacity: 1 })
      const mesh = new THREE.Mesh(geometry, mat)
      mesh.renderOrder = order
      mesh.visible = false
      scene.add(mesh)
      return { mesh, mat }
    }
    const current = make(0)
    const incoming = make(1)

    const view = { u: 0.5, lat: -0.04, fov: base }
    let disposed = false
    let frame = 0
    let anim: ((now: number) => boolean) | null = null
    let here: Viewpoint | undefined
    let velocity = { u: 0, lat: 0 }
    let token = 0
    let wanted: string | null = null

    /* ---- textures: decoded on demand, kept only near where you are ---- */

    const textures = new Map<string, Promise<THREE.Texture>>()
    const loadTexture = (src: string, onProgress?: (p: number) => void) => {
      let job = textures.get(src)
      if (job) return job
      job = (async () => {
        const res = await fetch(src)
        if (!res.ok) throw new Error(`The panorama could not be fetched (${res.status}).`)
        /* Progress, where the server says how big the file is. */
        const total = Number(res.headers.get('content-length')) || 0
        let blob: Blob
        if (res.body && total && onProgress) {
          const reader = res.body.getReader()
          const parts: Uint8Array[] = []
          let got = 0
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            parts.push(value)
            got += value.length
            onProgress(Math.min(1, got / total))
          }
          blob = new Blob(parts as BlobPart[])
        } else {
          blob = await res.blob()
        }
        return toTexture(blob)
      })()
      job.catch(() => textures.delete(src))
      textures.set(src, job)
      return job
    }

    /* A downloaded panorama, checked, sized for this GPU and uploaded. */
    const toTexture = async (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      try {
        const img = new Image()
        img.decoding = 'async'
        img.src = url
        await img.decode().catch(() => { throw new Error('The panorama file could not be decoded.') })
        /* A panorama is 2:1 or it is not a panorama — wrapping anything
           else round a sphere bends the room. */
        if (Math.abs(img.naturalWidth / img.naturalHeight - 2) > 0.02) {
          throw new Error('That file is not a 360° equirectangular panorama.')
        }
        let source: HTMLImageElement | HTMLCanvasElement = img
        if (img.naturalWidth > maxTex) {
          const c = document.createElement('canvas')
          c.width = maxTex
          c.height = maxTex / 2
          c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
          source = c
        }
        const tex = new THREE.Texture(source)
        tex.colorSpace = THREE.SRGBColorSpace
        /* Magnified everywhere at these sizes, so mipmaps would only cost memory. */
        tex.generateMipmaps = false
        tex.minFilter = THREE.LinearFilter
        tex.magFilter = THREE.LinearFilter
        tex.needsUpdate = true
        /* Upload now, so the dissolve does not stall on its first frame. */
        renderer.initTexture(tex)
        return tex
      } finally {
        URL.revokeObjectURL(url)
      }
    }

    /*
      THE SHARP VERSION, where you stand. Each place also has a 2x panorama;
      once you have arrived it is fetched and swapped in over the ordinary one
      (same picture, same alignment, so nothing moves), and released when you
      walk on. Only one is ever held: at 7648x3824 it is ~117 MB of texture,
      which a tablet can spare once but not three times. A phone, or a GPU that
      cannot take an 8K texture, keeps the ordinary panorama.
    */
    const hdAllowed = maxTex >= 8192 && Math.min(window.screen.width, window.screen.height) >= 600
    let hd: THREE.Texture | null = null
    const releaseHd = () => { hd?.dispose(); hd = null }
    const sharpen = async (at: Viewpoint, mine: number) => {
      if (!hdAllowed || !at.hd) return
      try {
        const res = await fetch(at.hd)
        if (!res.ok) return
        const tex = await toTexture(await res.blob())
        if (disposed || mine !== token || here?.id !== at.id) { tex.dispose(); return }
        current.mat.map = tex
        current.mat.needsUpdate = true
        releaseHd()
        hd = tex
        invalidate()
      } catch {
        /* The ordinary panorama stays up; it is still the room. */
      }
    }

    /* Keep here and its neighbours — an arrow away, the room queue's
       included — and let the rest go. Warm the neighbours' files. */
    const settle = (at: Viewpoint) => {
      const near = spots(at).map((h) => viewpoint(h.to)).filter((v): v is Viewpoint => Boolean(v) && v!.id !== at.id)
      const keep = new Set([at.src, ...near.map((v) => v.src)])
      for (const [src, job] of textures) {
        if (keep.has(src)) continue
        textures.delete(src)
        void job.then((t) => t.dispose(), () => {})
      }
      for (const next of near) {
        if (!textures.has(next.src)) void fetch(next.src, { priority: 'low' } as RequestInit).catch(() => {})
      }
    }

    /* ---- drawing ---- */

    const tmp = new THREE.Vector3()
    const draw = (now: number) => {
      frame = 0
      if (disposed) return
      let more = false
      if (anim) {
        if (anim(now)) more = true
        else anim = null
      }
      /* A flick keeps turning a little after the finger lifts. */
      if (!anim && (Math.abs(velocity.u) > 0.00002 || Math.abs(velocity.lat) > 0.00002)) {
        view.u = (view.u + velocity.u + 1) % 1
        view.lat = Math.max(-latLimit(view.fov), Math.min(latLimit(view.fov), view.lat + velocity.lat))
        velocity.u *= 0.9
        velocity.lat *= 0.9
        more = true
      }
      /* Zooming out widens the view, so the limit can tighten under it. */
      view.lat = Math.max(-latLimit(view.fov), Math.min(latLimit(view.fov), view.lat))
      camera.fov = view.fov
      camera.updateProjectionMatrix()
      camera.lookAt(direction(view.u, view.lat, tmp))
      renderer.render(scene, camera)
      placeHotspots()
      if (more) invalidate()
    }
    function invalidate() { if (!frame && !disposed) frame = requestAnimationFrame(draw) }

    /* The arrows are DOM, pinned to the photograph by projecting their
       direction each frame — crisp at any size, and real buttons. */
    const w = new THREE.Vector3()
    const placeHotspots = () => {
      if (!here) return
      const W = el.clientWidth
      const H = el.clientHeight
      spots(here).forEach((h, i) => {
        const node = hotRefs.current.get(i)
        if (!node) return
        const lat = (0.5 - h.v) * Math.PI
        direction(h.u, lat, w).applyMatrix4(current.mesh.matrixWorld)
        /* Behind the camera, or hidden while a step is under way. */
        const facing = w.clone().normalize().dot(camera.getWorldDirection(tmp)) > 0.05
        w.project(camera)
        const visible = facing && !anim && Math.abs(w.x) < 1.15 && Math.abs(w.y) < 1.15
        node.style.opacity = visible ? '1' : '0'
        node.style.pointerEvents = visible ? 'auto' : 'none'
        const x = ((w.x + 1) / 2) * W
        const y = ((1 - w.y) / 2) * H
        /* Nearer the bottom of the photograph is nearer your feet: larger. */
        const scale = Math.max(0.7, Math.min(1.25, 0.8 + (h.v - 0.58) * 4)) * (base / view.fov) ** 0.5
        node.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`
      })
    }

    /* ---- moving ---- */

    const animate = (ms: number, step: (k: number) => void) => new Promise<void>((resolve) => {
      const t0 = performance.now()
      anim = (now) => {
        const k = Math.min(1, (now - t0) / ms)
        step(ease(k))
        if (k >= 1) { resolve(); return false }
        return true
      }
      invalidate()
    })

    const goTo = async (id: string) => {
      const target = viewpoint(id)
      if (!target) {
        report({ error: { kind: 'asset', message: 'That place is not in the showroom.' } })
        return
      }
      wanted = id
      if (here?.id === id && !status.error) return
      const mine = ++token
      const from = here
      velocity = { u: 0, lat: 0 }
      report({ error: null })

      /* Only say "loading" if it is going to take long enough to notice. */
      let shownProgress = false
      const timer = window.setTimeout(() => { shownProgress = true; report({ progress: 0 }) }, 160)
      const textureJob = loadTexture(target.src, (p) => { if (shownProgress) report({ progress: p }) })

      /* The lunge: turn to the arrow you tapped and lean in, while loading. */
      const arrow = from ? spots(from).find((h) => h.to === id) : undefined
      if (from && arrow) {
        const u0 = view.u
        const du = wrapDelta(u0, arrow.u)
        const lat0 = view.lat
        const fov0 = view.fov
        const lunge = animate(TURN_MS, (k) => {
          view.u = (u0 + du * k + 1) % 1
          view.lat = lat0 + (-0.08 - lat0) * k
          view.fov = fov0 + (base * LUNGE - fov0) * k
        })
        await lunge
      }

      let tex: THREE.Texture
      try {
        tex = await textureJob
      } catch (err) {
        window.clearTimeout(timer)
        if (mine !== token) return
        report({ progress: null, error: { kind: 'asset', message: (err as Error).message } })
        /* Ease back out of the lunge so the room you are in is usable. */
        const fov0 = view.fov
        await animate(260, (k) => { view.fov = fov0 + (base - fov0) * k })
        return
      }
      window.clearTimeout(timer)
      if (mine !== token || disposed) return
      report({ progress: null })

      /* Turned so the arrival direction is exactly where the camera looks —
         or, coming BACK to a place, the way you were looking when you left. */
      const asked = cb.current.look?.id === target.id ? cb.current.look : null
      const facing = asked ? asked.u : arrivalFacing(from, target, view.u)
      const latEnd = asked ? asked.lat : -0.04
      incoming.mat.map = tex
      incoming.mat.needsUpdate = true
      incoming.mat.opacity = 0
      incoming.mesh.rotation.y = (facing - view.u) * Math.PI * 2
      incoming.mesh.visible = true
      setShown(null)

      if (!current.mesh.visible) {
        /* The first room: nothing to dissolve from. */
        incoming.mat.opacity = 1
      }
      const fov0 = view.fov
      const lat0 = view.lat
      await animate(current.mesh.visible ? FADE_MS : 380, (k) => {
        incoming.mat.opacity = k
        view.fov = fov0 + (base - fov0) * k
        view.lat = lat0 + (latEnd - lat0) * k
      })
      if (mine !== token || disposed) return

      /* Fold the rotation into the camera and make the new room the current one. */
      current.mat.map = tex
      current.mat.needsUpdate = true
      /* The last place's sharp version is off screen now. */
      releaseHd()
      current.mat.opacity = 1
      current.mesh.visible = true
      incoming.mesh.visible = false
      incoming.mat.map = null
      view.u = facing
      here = target
      setShown(target.id)
      settle(target)
      void sharpen(target, mine)
      cb.current.onArrive?.(target.id)
      invalidate()
    }

    engine.current = { goTo: (id) => void goTo(id), redraw: invalidate, rewarm: () => { if (here) settle(here) } }
    cb.current.onReady?.({
      zoom: (by) => {
        const f0 = view.fov
        const f1 = Math.max(FOV_MIN, Math.min(FOV_MAX, f0 * by))
        void animate(220, (k) => { view.fov = f0 + (f1 - f0) * k })
      },
      retry: () => { if (wanted) void goTo(wanted) },
      getView: () => ({ u: view.u, lat: view.lat }),
    })

    /* ---- looking ---- */

    const pointers = new Map<number, { x: number; y: number }>()
    let pinchFrom: { dist: number; fov: number } | null = null
    let travelled = 0
    let last = { x: 0, y: 0, t: 0 }

    /* Exactly the angle one pixel covers, so the room stays under the finger. */
    const perPixel = () => {
      const h = 2 * Math.atan(Math.tan((view.fov * Math.PI) / 360) * camera.aspect)
      return h / (Math.PI * 2) / Math.max(1, el.clientWidth)
    }

    const onDown = (e: PointerEvent) => {
      /* No capture when the press starts on an arrow: capture would steal its
         click. The moves still reach us — they bubble from wherever the
         pointer is inside the room. */
      if (!(e.target as Element).closest('.svw__hot')) {
        try { el.setPointerCapture(e.pointerId) } catch { /* turn without capture */ }
      }
      dragged.current = false
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      velocity = { u: 0, lat: 0 }
      travelled = 0
      last = { x: e.clientX, y: e.clientY, t: performance.now() }
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }]
        pinchFrom = { dist: Math.hypot(a.x - b.x, a.y - b.y), fov: view.fov }
      }
    }
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 2 && pinchFrom) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }]
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, pinchFrom.fov * (pinchFrom.dist / Math.max(1, dist))))
        invalidate()
        return
      }
      if (anim) return
      const dx = e.clientX - last.x
      const dy = e.clientY - last.y
      const now = performance.now()
      travelled += Math.abs(dx) + Math.abs(dy)
      if (travelled > TAP_SLOP) dragged.current = true
      /* The photograph follows the finger: drag right, look left. */
      const k = perPixel()
      view.u = (view.u - dx * k + 1) % 1
      view.lat = Math.max(-latLimit(view.fov), Math.min(latLimit(view.fov), view.lat + dy * k * Math.PI * 2))
      const dt = Math.max(8, now - last.t)
      /* A flick carries on, but never faster than a comfortable turn —
         an uncapped fast swipe spun the room half way round. */
      const cap = (v: number, max: number) => Math.max(-max, Math.min(max, v))
      velocity = {
        u: cap((-dx * k) * (16 / dt), 0.004),
        lat: cap((dy * k * Math.PI * 2) * (16 / dt), 0.012),
      }
      last = { x: e.clientX, y: e.clientY, t: now }
      invalidate()
    }
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      try { el.releasePointerCapture(e.pointerId) } catch { /* already released */ }
      if (pointers.size < 2) pinchFrom = null
      /* A still tap is not a flick. */
      if (travelled <= TAP_SLOP || performance.now() - last.t > 80) velocity = { u: 0, lat: 0 }
      invalidate()
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.fov * (1 + e.deltaY * 0.0012)))
      invalidate()
    }
    const noGesture = (e: Event) => e.preventDefault()
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return
      const step = 0.02 * (view.fov / base)
      if (e.key === 'ArrowLeft') view.u = (view.u - step + 1) % 1
      else if (e.key === 'ArrowRight') view.u = (view.u + step) % 1
      else if (e.key === 'ArrowUp') view.lat = Math.min(latLimit(view.fov), view.lat + step * 3)
      else if (e.key === 'ArrowDown') view.lat = Math.max(-latLimit(view.fov), view.lat - step * 3)
      else if (e.key === '+' || e.key === '=') view.fov = Math.max(FOV_MIN, view.fov * 0.9)
      else if (e.key === '-' || e.key === '_') view.fov = Math.min(FOV_MAX, view.fov * 1.1)
      else return
      e.preventDefault()
      invalidate()
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', noGesture)
    window.addEventListener('keydown', onKey)

    /* The GPU took its memory back (a backgrounded iPad tab, usually). */
    const onLost = (e: Event) => {
      e.preventDefault()
      report({ error: { kind: 'lost', message: 'The display paused to free graphics memory.' } })
    }
    renderer.domElement.addEventListener('webglcontextlost', onLost)

    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return
      camera.aspect = el.clientWidth / el.clientHeight
      /* Turning the iPad keeps the same zoom, relative to the new shape. */
      const next = baseFovFor(camera.aspect)
      view.fov *= next / base
      base = next
      camera.updateProjectionMatrix()
      renderer.setSize(el.clientWidth, el.clientHeight, false)
      invalidate()
    })
    ro.observe(el)

    return () => {
      disposed = true
      engine.current = null
      if (frame) cancelAnimationFrame(frame)
      ro.disconnect()
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', noGesture)
      window.removeEventListener('keydown', onKey)
      renderer.domElement.removeEventListener('webglcontextlost', onLost)
      for (const job of textures.values()) void job.then((t) => t.dispose(), () => {})
      releaseHd()
      geometry.dispose()
      current.mat.dispose()
      incoming.mat.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  /* The address changed: walk there. */
  useEffect(() => { engine.current?.goTo(viewId) }, [viewId])
  /* The queue's arrows can be known only after the room list loads. */
  const queueKey = (queue ?? []).map((q) => `${q.from}>${q.to}`).join('|')
  useEffect(() => { engine.current?.rewarm(); engine.current?.redraw() }, [queueKey])

  const at = viewpoint(shown)
  const here = at ? spots(at) : []

  /* New arrows on screen need placing before the next frame shows them. */
  useEffect(() => { engine.current?.redraw() }, [shown, here.length])

  return (
    <div className="svw" ref={host} role="application"
      aria-label="360 degree room. Drag to look around; use the arrows on the floor to move.">
      {at && here.map((h, i) => {
        const to = viewpoint(h.to)
        if (!to) return null
        const q = 'kind' in h ? h : null
        const label = q ? q.name : hotspotLabel(at, to)
        const door = to.room !== at.room
        return (
          <button
            key={`${at.id}-${h.to}`}
            ref={(node) => { if (node) hotRefs.current.set(i, node); else hotRefs.current.delete(i) }}
            className={`svw__hot ${door ? 'is-door' : ''} ${q ? `is-queue is-${q.kind}` : ''}`}
            onClick={(e) => { if (e.detail === 0 || !dragged.current) cb.current.onGo(h.to) }}
            aria-label={q ? `${q.title}: ${q.name}` : door ? `Go through to the ${label}` : `Walk to ${label}`}
          >
            <span className="svw__ring" aria-hidden><ArrowGlyph /></span>
            <span className="svw__label">
              {q && <em>{q.title}</em>}
              {label}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function ArrowGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 15l7-7 7 7" />
    </svg>
  )
}
