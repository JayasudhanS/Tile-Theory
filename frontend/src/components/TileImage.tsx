import { useMemo, useState, type CSSProperties } from 'react'
import type { Product } from '../data/types'
import { API_BASE } from '../data/repository'

/*
  Procedural tile imagery — a stand-in for real product photography (spec §29).

  Texture is generated from fractal noise lit by a distant light, which reads as
  genuine stone/marble/wood grain rather than flat colour. Deterministic per
  product id, so every module shows the same face for the same product.

  This is scaffolding with a clear seam: swap this component's output for real
  <img> assets when photography lands, and nothing else in the app changes.
  `detail` renders a zoomed, texture-forward crop for the info panel close-up.
*/

const BASE: Record<string, [string, string]> = {
  Beige:  ['#dcccae', '#c6b18b'],
  Grey:   ['#a39f99', '#84807a'],
  White:  ['#eeeae2', '#dcd6ca'],
  Black:  ['#38352f', '#232019'],
  Green:  ['#748a6b', '#576e51'],
}

// Stable numeric seed per product so the same tile always looks the same.
function seedOf(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0) % 9973
}
function rngFrom(seed: number) {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

/*
  Where an uploaded asset is served from. Keys are stored as
  `<kind>/<year>/<id>`, and the serving route appends the variant.

  Note the path is `/assets`, NOT `/api/assets`. Serving is deliberately mounted
  outside the API prefix because it is PUBLIC: a client's own phone loads these
  from a share page with no session, so it must not sit behind the admin
  router. Getting this wrong renders every photograph as a broken image.
*/
export function assetUrl(storageKey: string, variant: string): string {
  return `${API_BASE}/assets/${storageKey}/${variant}`
}

/*
  THE SAME ASSET, BUT CORS-CLEAN.

  `assetUrl` 302-redirects to the storage bucket, which is right for a plain
  <img>: the browser fetches it directly, the bytes never touch this process,
  and egress stays free.

  It is WRONG the moment those pixels are READ rather than merely shown — a
  WebGL texture, a mask sampled with getImageData, or an SVG rasterised into a
  canvas for download. Those all require Access-Control-Allow-Origin, and the
  bucket sends none, so the load fails outright: iMeta's panorama was a black
  sphere with nothing but a console line to say why.

  `?proxy=1` makes the API serve the bytes itself, from an origin that does send
  the header. Configuring CORS on the bucket is still the better answer and
  makes this unnecessary — it is one command, in README — but the app must not
  depend on a bucket setting to render its own rooms.
*/
export function corsSafeAssetUrl(storageKey: string, variant: string): string {
  return `${assetUrl(storageKey, variant)}?proxy=1`
}

/**
 * The photograph for a product, or null when none has been uploaded.
 * `card` is the 640px derivative; `full` is 1600px for the close-up.
 */
export function productImageUrl(product: Product, detail = false): string | null {
  return product.imageKey ? assetUrl(product.imageKey, detail ? 'full' : 'card') : null
}

/**
 * The tileable SURFACE texture, which is a different upload from the product
 * photograph — this is the one repeated across a floor or a canvas fill.
 */
export function productTextureUrl(product: Product): string | null {
  /* Textures are pattern FILLS that get rasterised on export, not pictures. */
  return product.textureKey ? corsSafeAssetUrl(product.textureKey, 'full') : null
}

/*
  The tile face as a URI. Shared by anything that needs the product's surface as
  a fill rather than as a picture: pattern tiling on a design canvas, the
  built showroom, IVA scenes. One face definition, so
  a product looks like itself everywhere (spec §14 rule 1).

  Returns the uploaded texture when there is one, and the generated face when
  there is not — so a half-photographed catalogue renders as a mix rather than
  as holes, and no caller needs to know which it got.
*/
export function tileFaceUri(product: Product, detail = false): string {
  /*
    TEXTURE, then PHOTO, then the generated face.

    The photo step was missing: with no texture this went straight to the
    generated artwork, so a showroom that uploaded only photographs — which is
    the sensible way to work — still saw FAKE tiles on every room floor, laying
    plan, moodboard and screen in iMeta, with the real photo appearing only on
    cards. Every surface here draws one face per tile with grout between, so a
    clean shot of a single tile is a correct face. A texture still wins when
    there is one, because it repeats without a join across a large slab.

    CORS-safe for the same reason the texture is: these faces are rasterised.
  */
  return productTextureUrl(product)
    ?? (product.imageKey ? corsSafeAssetUrl(product.imageKey, 'full') : null)
    ?? `data:image/svg+xml;utf8,${encodeURIComponent(buildSvg(product, detail))}`
}

/** Real-world aspect ratio (w/h) from the product's size, e.g. 600x1200 → 0.5. */
export function tileAspect(product: Product): number {
  const [w, h] = product.size.split('x').map((n) => parseInt(n, 10))
  if (!w || !h) return 1
  return w / h
}

/*
  ONE TILE AT ITS STATED SIZE, drawn by the server with the same code that lays
  it in a mockup (backend ai/mockups.ts tileSample). A product photograph is
  often a whole wall of tiles already laid; shown as a "1 × 1 ft" sample on
  the tray it promised sixty-four little squares, and the mockup — correctly —
  laid 1 ft ones. Keyed by the photograph and how it is read, so a new photo
  or a changed setting is a new picture.
*/
export function tileSampleUrl(product: Product, size: string): string {
  const v = encodeURIComponent(`${product.textureKey ?? product.imageKey ?? 'drawn'}-${product.faceShows ?? 'single'}-${product.type}`)
  return `${API_BASE}/assets/tile-sample/${encodeURIComponent(product.id)}?size=${encodeURIComponent(size)}&v=${v}`
}

export function TileImage({ product, detail = false, className, sampleSize }: {
  product: Product
  detail?: boolean
  className?: string
  /** Show ONE tile of this size ("300x300"), exactly as a mockup lays it — for the moodboard tray. */
  sampleSize?: string
}) {
  const svg = useMemo(() => buildSvg(product, detail), [product.id, detail])

  /*
    A photograph can 404 — the row can name a key whose bytes are missing, or
    storage can be unreachable. Falling back to the generated face means the
    worst case is a tile that looks like the rest of the catalogue, never an
    empty box in front of a client.
  */
  const [photoFailed, setPhotoFailed] = useState(false)
  const photo = photoFailed ? null : sampleSize ? tileSampleUrl(product, sampleSize) : productImageUrl(product, detail)

  const label = `${product.name}, ${product.finish} ${product.type.toLowerCase()}`

  if (photo) {
    /*
      THE PHOTO NEVER SIZES ITS FRAME. Faces sit in boxes shaped by CSS
      aspect-ratio (the shelf's square, a card's 4:3…), and such a box grows to
      fit content with a height of its own — so a bare portrait <img> stretched
      its square into a 2:3 tower while generated faces, which have no height,
      stayed square. Inside this wrapper the picture is absolutely placed, so
      every frame keeps the shape its CSS gives it, photo or not.

      The photo FILLS the frame like every other face on a shelf, trimmed from
      the centre where its shape differs — a tall shot of a tiled wall shows
      its middle, at the same size as its neighbours.
    */
    return (
      <span className={className}
        style={{ position: 'relative', display: 'block', width: '100%', height: '100%', overflow: 'hidden' }}>
        <img
          src={photo}
          alt={label}
          loading="lazy"
          decoding="async"
          /* A photographed tile is dragged onto boards like any other. Left
             draggable, the browser starts its own image drag, which cancels
             the board's pointer drag — so imported tiles would not move. */
          draggable={false}
          onError={() => setPhotoFailed(true)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', objectFit: 'cover',
            WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' } as CSSProperties}
        />
      </span>
    )
  }

  return (
    <div
      className={className}
      role="img"
      aria-label={label}
      style={{
        width: '100%', height: '100%',
        backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`,
        backgroundSize: 'cover', backgroundPosition: 'center',
      }}
    />
  )
}

function buildSvg(p: Product, detail: boolean): string {
  const [c1, c2] = BASE[p.colour] ?? BASE.Grey
  const seed = seedOf(p.id)
  const r = rngFrom(seed)
  const W = 420, H = 420
  // Zoomed-in close-up => larger features => lower spatial frequency.
  const z = detail ? 0.42 : 1

  let noiseAttrs: string
  let surfaceScale: number
  let lightOpacity: number

  switch (p.type) {
    case 'Marble':
      noiseAttrs = `type="turbulence" baseFrequency="${(0.006 * z).toFixed(4)} ${(0.022 * z).toFixed(4)}" numOctaves="5"`
      surfaceScale = 1.6
      lightOpacity = 0.55
      break
    case 'Wood':
      // Stretched along the plank so grain runs lengthwise.
      noiseAttrs = `type="fractalNoise" baseFrequency="${(0.004 * z).toFixed(4)} ${(0.10 * z).toFixed(4)}" numOctaves="4"`
      surfaceScale = 1.4
      lightOpacity = 0.5
      break
    case 'Concrete':
      noiseAttrs = `type="fractalNoise" baseFrequency="${(0.045 * z).toFixed(4)}" numOctaves="5"`
      surfaceScale = 1.3
      lightOpacity = 0.58
      break
    case 'Terrazzo':
      noiseAttrs = `type="fractalNoise" baseFrequency="${(0.06 * z).toFixed(4)}" numOctaves="3"`
      surfaceScale = 0.8
      lightOpacity = 0.30
      break
    default: // Stone
      noiseAttrs = `type="fractalNoise" baseFrequency="${(0.028 * z).toFixed(4)}" numOctaves="5"`
      surfaceScale = 1.7
      lightOpacity = 0.62
  }

  // Marble gets explicit veins on top of the noise; terrazzo gets mineral chips.
  let overlay = ''
  if (p.type === 'Marble') {
    const veins = detail ? 4 : 3
    for (let i = 0; i < veins; i++) {
      const y = r() * H
      const d = `M -20 ${y.toFixed(0)} C ${W * 0.28} ${(y + (r() - 0.5) * 150).toFixed(0)}, ${W * 0.62} ${(y + (r() - 0.5) * 150).toFixed(0)}, ${W + 20} ${(y + (r() - 0.5) * 110).toFixed(0)}`
      overlay += `<path d="${d}" stroke="rgba(255,255,255,${(0.14 + r() * 0.20).toFixed(2)})" stroke-width="${(1 + r() * 3.5).toFixed(1)}" fill="none" filter="url(#soft)"/>`
      overlay += `<path d="${d}" stroke="rgba(60,50,40,0.10)" stroke-width="1" fill="none" transform="translate(2,3)"/>`
    }
  } else if (p.type === 'Terrazzo') {
    const chips = detail ? 70 : 110
    for (let i = 0; i < chips; i++) {
      const x = (r() * W).toFixed(0)
      const y = (r() * H).toFixed(0)
      const rad = (2 + r() * (detail ? 13 : 8)).toFixed(1)
      const rot = (r() * 90).toFixed(0)
      const shade = r()
      const col = shade > 0.72 ? 'rgba(255,255,255,.62)'
        : shade > 0.46 ? 'rgba(40,34,28,.30)'
        : shade > 0.24 ? 'rgba(150,120,85,.34)'
        : 'rgba(110,130,110,.28)'
      overlay += `<ellipse cx="${x}" cy="${y}" rx="${rad}" ry="${(+rad * 0.72).toFixed(1)}" transform="rotate(${rot} ${x} ${y})" fill="${col}"/>`
    }
  }

  // Structured faces get a shallow relief grid — kept very faint, because at card
  // size a strong grid reads as graph paper rather than a textured face.
  /* The finish is the only word for the face now, so the relief and the
     sheen read it: structured or rough takes the grid, polished, glossy
     or lappato takes the highlight. */
  const face = p.finish.toLowerCase()
  const relief = /structur|rough|grip/.test(face)
    ? `<rect width="${W}" height="${H}" fill="url(#grid)"/>` : ''
  const sheen = /polish|gloss|lappato|satin/.test(face)
    ? `<rect width="${W}" height="${H}" fill="url(#sheen)"/>` : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="rgba(255,255,255,.20)"/>
      <stop offset=".45" stop-color="rgba(255,255,255,0)"/>
      <stop offset="1" stop-color="rgba(255,255,255,.12)"/>
    </linearGradient>
    <pattern id="grid" width="${(70 / z).toFixed(0)}" height="${(70 / z).toFixed(0)}" patternUnits="userSpaceOnUse">
      <path d="M${(70 / z).toFixed(0)} 0 L0 0 0 ${(70 / z).toFixed(0)}" fill="none" stroke="rgba(0,0,0,.022)" stroke-width="1"/>
    </pattern>
    <filter id="soft"><feGaussianBlur stdDeviation="1.4"/></filter>
    <filter id="tex" x="0" y="0" width="100%" height="100%">
      <feTurbulence ${noiseAttrs} seed="${seed}" result="n"/>
      <feDiffuseLighting in="n" lighting-color="#ffffff" surfaceScale="${surfaceScale}" result="light">
        <feDistantLight azimuth="235" elevation="58"/>
      </feDiffuseLighting>
    </filter>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <g style="mix-blend-mode:overlay" opacity="${lightOpacity}">
    <rect width="${W}" height="${H}" filter="url(#tex)"/>
  </g>
  ${overlay}${relief}${sheen}
</svg>`
}
