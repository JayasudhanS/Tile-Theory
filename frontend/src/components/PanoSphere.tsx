import { useRef, useEffect, useCallback } from 'react'
import * as THREE from 'three'
import type { Room } from '../data/types'
import { corsSafeAssetUrl } from './TileImage'
import './PanoSphere.css'

/*
  A real 360° room, projected the way Street View projects one.

  The previous viewer laid the equirectangular photograph out FLAT and panned it
  sideways. That is not a panorama — an equirectangular image is a sphere
  unwrapped, so shown flat it is stretched everywhere except the horizon, and
  looking "up" walks off the top of a picture rather than tilting a head.

  Here the photograph is mapped onto the inside of a sphere and a perspective
  camera sits at the centre. The owner turns rather than scrolls. There is still
  no way to WALK — the camera never leaves the origin, which is exactly the
  constraint the spec sets (§23): a client looks around from where they stand.

  LOOK-ONLY. It used to lay tiles into the room through a mask per surface and
  resolve a tap to the surface under it; surfaces were removed with iMockup's
  change to TTMockup, so the room is shown exactly as shot.
*/

const FOV_DEFAULT = 75
const FOV_MIN = 32          // zoomed in
const FOV_MAX = 100         // wide
const PITCH_LIMIT = Math.PI / 2 - 0.12   // stop just short of straight up/down

/*
  A texture that survives a bucket with no CORS policy.

  WebGL may only sample a cross-origin image if the server said so, and three
  reports a missing Access-Control-Allow-Origin as an ordinary load failure — so
  the symptom is a BLACK ROOM with the real cause buried in the console. A plain
  <img> has no such rule, which is why product photographs were fine and only
  this viewer broke.

  The CDN is still tried first, because that is where the bytes should come from
  and its egress is free. Only when that fails does the second attempt ask our
  own API for the same object (`?proxy=1`), which is same-origin and therefore
  always allowed. Put a CORS policy on the bucket and this fallback stops firing
  on its own; nothing here needs changing.
*/
function loadTexture(
  loader: THREE.TextureLoader,
  storageKey: string,
  variant: string,
  onLoad?: () => void,
): THREE.Texture {
  const direct = corsSafeAssetUrl(storageKey, variant)
  const tex = loader.load(
    direct,
    () => onLoad?.(),
    undefined,
    () => {
      loader.load(`${direct}?proxy=1`, (viaApi) => {
        /* Hand the pixels to the texture the scene is already holding, rather
           than swapping the object out from under its material. */
        tex.image = viaApi.image
        tex.needsUpdate = true
        onLoad?.()
      })
    },
  )
  return tex
}

export function PanoSphere({ room, interactive = true }: {
  room: Pick<Room, 'name' | 'panoKey'>
  interactive?: boolean
}) {
  const mount = useRef<HTMLDivElement>(null)
  const scene = useRef<{
    /** Draws one frame. Called whenever the view or the scene changes. */
    draw: () => void
    dispose: () => void
  } | null>(null)

  /* Where the camera is looking. Kept in a ref, not state — a drag updates it
     every frame and re-rendering React 60 times a second would be absurd. */
  const view = useRef({ yaw: 0, pitch: 0, fov: FOV_DEFAULT })

  /* ---------------------------------------------------------------- setup */

  useEffect(() => {
    const el = mount.current
    if (!el || !room.panoKey) return

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    /*
      The third argument is false so three does NOT write inline width/height
      onto the canvas. Inline styles beat the stylesheet, which left the canvas
      frozen at whatever size the container happened to be on the very first
      measurement — a room opened while the pane was narrow stayed narrow
      forever. CSS keeps it at 100%; this call only sizes the drawing buffer.
    */
    renderer.setSize(el.clientWidth, el.clientHeight, false)
    el.appendChild(renderer.domElement)

    const three = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(FOV_DEFAULT, el.clientWidth / el.clientHeight, 0.1, 1000)

    /*
      The sphere is turned inside out (scale.x = -1) so its texture faces the
      camera at the centre. Without it the room renders on the outside and the
      viewer sees nothing but backfaces.
    */
    const geometry = new THREE.SphereGeometry(500, 64, 40)
    geometry.scale(-1, 1, 1)

    const loader = new THREE.TextureLoader()
    loader.setCrossOrigin('anonymous')

    const panoTex = loadTexture(loader, room.panoKey, 'full', () => draw())
    panoTex.colorSpace = THREE.SRGBColorSpace
    panoTex.minFilter = THREE.LinearFilter

    const material = new THREE.MeshBasicMaterial({ map: panoTex })
    three.add(new THREE.Mesh(geometry, material))

    /*
      RENDER ON DEMAND.

      A panorama only changes when someone turns, zooms, resizes, or the texture
      arrives. A loop redrawing it 60 times a second regardless would drain an
      iPad to show a still picture, so every one of those causes calls draw().
    */
    const draw = () => {
      const v = view.current
      camera.fov = v.fov
      camera.updateProjectionMatrix()

      /* Spherical to cartesian: yaw around the vertical axis, pitch up/down. */
      const target = new THREE.Vector3(
        Math.cos(v.pitch) * Math.sin(v.yaw),
        Math.sin(v.pitch),
        Math.cos(v.pitch) * Math.cos(v.yaw),
      )
      camera.lookAt(target)
      renderer.render(three, camera)
    }

    const onResize = () => {
      if (!el.clientWidth) return
      camera.aspect = el.clientWidth / el.clientHeight
      camera.updateProjectionMatrix()
      renderer.setSize(el.clientWidth, el.clientHeight, false)
      draw()
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(el)

    scene.current = {
      draw,
      dispose: () => {
        ro.disconnect()
        geometry.dispose()
        material.dispose()
        panoTex.dispose()
        renderer.dispose()
        el.removeChild(renderer.domElement)
      },
    }

    return () => { scene.current?.dispose(); scene.current = null }
  }, [room.panoKey])

  /* ------------------------------------------------------------- gestures */

  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null)
  const pinch = useRef<{ dist: number; fov: number } | null>(null)

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (!interactive) return
    /* Capture keeps the drag alive when the finger leaves the canvas. It can
       throw for a pointer the browser no longer tracks — which must cost the
       capture, never the gesture: an uncaught throw here left drag unset and
       the room refused to turn. */
    try { (e.target as Element).setPointerCapture?.(e.pointerId) } catch { /* turn without capture */ }
    drag.current = { x: e.clientX, y: e.clientY, yaw: view.current.yaw, pitch: view.current.pitch }
  }, [interactive])

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    /* Scale by field of view: zoomed in, the same finger travel should turn the
       head less, or the room lurches. */
    const k = (view.current.fov / FOV_DEFAULT) * 0.0032
    view.current.yaw = d.yaw - (e.clientX - d.x) * k
    view.current.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, d.pitch + (e.clientY - d.y) * k))
    scene.current?.draw()
  }, [])

  const endDrag = useCallback(() => { drag.current = null }, [])

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!interactive) return
    view.current.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.current.fov + e.deltaY * 0.05))
    scene.current?.draw()
  }, [interactive])

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    if (!interactive || e.touches.length !== 2) return
    const [a, b] = [e.touches[0], e.touches[1]]
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    if (!pinch.current) { pinch.current = { dist, fov: view.current.fov }; return }
    const ratio = pinch.current.dist / dist
    view.current.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, pinch.current.fov * ratio))
    scene.current?.draw()
  }, [interactive])

  const onTouchEnd = useCallback(() => { pinch.current = null }, [])

  return (
    <div
      ref={mount}
      className={`psph ${interactive ? 'is-live' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onWheel={onWheel}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      role="img"
      aria-label={`${room.name}, a 360 degree room. Drag to look around.`}
    />
  )
}
