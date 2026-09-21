import { useMemo } from 'react'
import type { Product } from '../data/types'
import { tileFaceUri } from './TileImage'

/*
  SCENE ART — the photographic layer.

  The design calls for interior and product photography on every card. Until that
  photography exists, this composes the same shots procedurally: slabs standing on
  a plinth against a lit wall, a vessel with branches, a slatted timber panel, an
  interior with a sofa and a window. Real product faces are used for the slabs, so
  a card is showing actual catalogue materials rather than decoration.

  THE SEAM: every scene takes an optional `photo`. Supply a URL and the component
  renders that instead, with the same crop and overlay treatment. Nothing else in
  the app changes when real photography lands (spec §29).
*/

export type SceneKind = 'slabs' | 'collection' | 'interior' | 'panel' | 'library' | 'boards'

const WARM: Record<string, [string, string, string]> = {
  // wall, floor, light
  slabs: ['#cdbfa8', '#b8a68c', '#f6e6c9'],
  collection: ['#d8d2c6', '#c3bcae', '#f7f2e6'],
  interior: ['#c9bda9', '#a8977d', '#ffeecd'],
  panel: ['#cfc3ad', '#b3a68e', '#f8ecd6'],
  library: ['#c9cfc2', '#aab19f', '#f2f5e9'],
  boards: ['#3a332b', '#241f1a', '#c99a63'],
}

export function SceneArt({ kind, products, photo, className, seed = 0 }: {
  kind: SceneKind
  /** Real catalogue faces used inside the composition. */
  products?: Product[]
  /** When real photography exists, pass it and the composition steps aside. */
  photo?: string
  className?: string
  seed?: number
}) {
  const svg = useMemo(() => buildScene(kind, products ?? [], seed), [kind, products, seed])

  if (photo) {
    return (
      <div
        className={className}
        style={{
          width: '100%', height: '100%',
          backgroundImage: `url("${photo}")`,
          backgroundSize: 'cover', backgroundPosition: 'center',
        }}
      />
    )
  }

  return (
    <div
      className={className}
      role="presentation"
      style={{
        width: '100%', height: '100%',
        backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`,
        backgroundSize: 'cover', backgroundPosition: 'center',
      }}
    />
  )
}

const W = 1200
const H = 800

function rng(seed: number) {
  let s = seed * 9301 + 49297
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
}

function buildScene(kind: SceneKind, products: Product[], seed: number): string {
  const [wall, floor, light] = WARM[kind] ?? WARM.slabs
  const r = rng(seed + 7)
  const faces = products.slice(0, 6).map((p) => tileFaceUri(p))

  const body =
    kind === 'interior' ? interiorScene(faces, r)
      : kind === 'boards' ? boardsScene(faces, r)
        : kind === 'library' ? libraryScene(r)
          : slabScene(faces, r, kind)

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="wall" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="${shade(wall, 1.10)}"/>
      <stop offset="1" stop-color="${shade(wall, 0.86)}"/>
    </linearGradient>
    <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${shade(floor, 1.04)}"/>
      <stop offset="1" stop-color="${shade(floor, 0.80)}"/>
    </linearGradient>
    <radialGradient id="key" cx="34%" cy="22%" r="70%">
      <stop offset="0" stop-color="${light}" stop-opacity=".55"/>
      <stop offset="1" stop-color="${light}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="vig" cx="50%" cy="46%" r="76%">
      <stop offset="0.55" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity=".30"/>
    </radialGradient>
    <linearGradient id="grad-slab" x1="0" y1="0" x2="1" y2="0.4">
      <stop offset="0" stop-color="#fff" stop-opacity=".22"/>
      <stop offset="0.5" stop-color="#fff" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity=".10"/>
    </linearGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="26"/></filter>
    <filter id="soft2"><feGaussianBlur stdDeviation="9"/></filter>
  </defs>
  ${body}
  <rect width="${W}" height="${H}" fill="url(#key)"/>
  <rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>`
}

/* ---------- a plinth of standing slabs, the product-vignette shot ---------- */

function slabScene(faces: string[], r: () => number, kind: SceneKind): string {
  const horizon = H * 0.66
  let out = `<rect width="${W}" height="${horizon}" fill="url(#wall)"/>
    <rect y="${horizon}" width="${W}" height="${H - horizon}" fill="url(#floor)"/>`

  // A slatted timber panel down one side gives the shot depth.
  const slatSide = r() > 0.5 ? 'right' : 'left'
  out += slats(slatSide, horizon, r)

  // Plinth
  const px = W * 0.10, pw = W * 0.74, ph = 46
  const py = horizon - 6
  out += `<ellipse cx="${px + pw / 2}" cy="${py + ph + 26}" rx="${pw * 0.56}" ry="26" fill="#000" opacity=".16" filter="url(#soft)"/>`
  out += `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="4" fill="${shade(WARM[kind]?.[1] ?? '#b8a68c', 1.06)}"/>`
  out += `<rect x="${px}" y="${py}" width="${pw}" height="6" fill="#fff" opacity=".24"/>`

  // Standing slabs — varied heights and widths, leaning slightly, front to back.
  const count = Math.max(3, Math.min(5, faces.length || 4))
  let x = px + pw * 0.10
  for (let i = 0; i < count; i++) {
    const hgt = 190 + r() * 230
    const wid = 96 + r() * 108
    const y = py - hgt
    const lean = (r() - 0.5) * 2.4
    const face = faces[i % Math.max(1, faces.length)]

    // contact shadow
    out += `<ellipse cx="${x + wid / 2}" cy="${py + 6}" rx="${wid * 0.62}" ry="12" fill="#000" opacity=".26" filter="url(#soft2)"/>`
    out += `<g transform="rotate(${lean.toFixed(2)} ${x + wid / 2} ${py})">`
    if (face) {
      out += `<image href="${face}" x="${x}" y="${y}" width="${wid}" height="${hgt}" preserveAspectRatio="none"/>`
    } else {
      out += `<rect x="${x}" y="${y}" width="${wid}" height="${hgt}" fill="#cfc6b6"/>`
    }
    out += `<rect x="${x}" y="${y}" width="${wid}" height="${hgt}" fill="url(#grad-slab)"/>`
    // edge highlight — reads as a real slab thickness
    out += `<rect x="${x}" y="${y}" width="5" height="${hgt}" fill="#fff" opacity=".28"/>`
    out += `</g>`
    x += wid * (0.62 + r() * 0.2)
  }

  // A vessel with branches, off to one side.
  out += vessel(slatSide === 'left' ? W * 0.80 : W * 0.13, py, 1 + r() * 0.25, r)
  return out
}

/* ---------- an interior: sofa, window, plant ---------- */

function interiorScene(faces: string[], r: () => number): string {
  const horizon = H * 0.62
  let out = `<rect width="${W}" height="${horizon}" fill="url(#wall)"/>`

  // Floor gets a real product face, laid in perspective bands.
  const floorFace = faces[0]
  out += `<rect y="${horizon}" width="${W}" height="${H - horizon}" fill="url(#floor)"/>`
  if (floorFace) {
    const rows = 7
    for (let i = 0; i < rows; i++) {
      const t0 = Math.pow(i / rows, 2.0), t1 = Math.pow((i + 1) / rows, 2.0)
      const y = horizon + (H - horizon) * t0
      const h = (H - horizon) * (t1 - t0) + 1
      const tw = 90 + 260 * (i / rows)
      for (let x = -tw; x < W + tw; x += tw) {
        out += `<image href="${floorFace}" x="${(x + (i % 2 ? tw / 2 : 0)).toFixed(0)}" y="${y.toFixed(0)}" width="${(tw - 2).toFixed(0)}" height="${h.toFixed(0)}" preserveAspectRatio="none" opacity=".92"/>`
      }
    }
    out += `<rect y="${horizon}" width="${W}" height="${H - horizon}" fill="#000" opacity=".10"/>`
  }

  // Feature wall in a second product.
  const wallFace = faces[1]
  const fx = W * 0.30, fw = W * 0.42
  if (wallFace) {
    out += `<image href="${wallFace}" x="${fx}" y="${H * 0.06}" width="${fw}" height="${horizon - H * 0.06}" preserveAspectRatio="none" opacity=".95"/>`
    out += `<rect x="${fx}" y="${H * 0.06}" width="${fw}" height="${horizon - H * 0.06}" fill="url(#grad-slab)"/>`
  }

  // Window with daylight, left.
  out += `<rect x="${W * 0.02}" y="${H * 0.10}" width="${W * 0.24}" height="${horizon - H * 0.14}" rx="4" fill="#f6efdd" opacity=".92"/>
    <rect x="${W * 0.02}" y="${H * 0.10}" width="${W * 0.24}" height="${horizon - H * 0.14}" rx="4" fill="none" stroke="#3a332b" stroke-width="7" opacity=".5"/>
    <line x1="${W * 0.14}" y1="${H * 0.10}" x2="${W * 0.14}" y2="${horizon - H * 0.04}" stroke="#3a332b" stroke-width="5" opacity=".4"/>`

  // Slatted panel, right.
  out += slats('right', horizon, r)

  // Sofa + table silhouettes
  const sy = horizon + 20
  out += `<ellipse cx="${W * 0.52}" cy="${sy + 118}" rx="${W * 0.30}" ry="30" fill="#000" opacity=".20" filter="url(#soft)"/>`
  out += `<rect x="${W * 0.28}" y="${sy}" width="${W * 0.46}" height="96" rx="20" fill="#b9ac97"/>
    <rect x="${W * 0.30}" y="${sy - 54}" width="${W * 0.42}" height="66" rx="18" fill="#c6b9a4"/>
    <rect x="${W * 0.33}" y="${sy - 40}" width="76" height="48" rx="12" fill="#a2947e" opacity=".8"/>
    <rect x="${W * 0.55}" y="${sy - 40}" width="76" height="48" rx="12" fill="#a2947e" opacity=".8"/>`
  out += `<rect x="${W * 0.42}" y="${sy + 108}" width="${W * 0.20}" height="40" rx="6" fill="#7d6b53"/>`

  out += plant(W * 0.20, horizon + 40, 1.25)
  return out
}

/* ---------- a moodboard flat-lay on a dark ground ---------- */

function boardsScene(faces: string[], r: () => number): string {
  let out = `<rect width="${W}" height="${H}" fill="url(#wall)"/>`
  // scattered squares and discs, as a flat-lay of samples
  const items = Math.max(4, Math.min(6, faces.length || 5))
  for (let i = 0; i < items; i++) {
    const size = 180 + r() * 190
    const x = W * (0.10 + (i % 3) * 0.28) + (r() - 0.5) * 60
    const y = H * (0.16 + Math.floor(i / 3) * 0.36) + (r() - 0.5) * 50
    const rot = (r() - 0.5) * 16
    const face = faces[i % Math.max(1, faces.length)]
    out += `<g transform="rotate(${rot.toFixed(1)} ${x + size / 2} ${y + size / 2})">
      <rect x="${x + 6}" y="${y + 10}" width="${size}" height="${size}" rx="8" fill="#000" opacity=".34" filter="url(#soft2)"/>`
    if (i % 3 === 2) {
      out += `<clipPath id="c${i}"><circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}"/></clipPath>`
      out += face
        ? `<image href="${face}" x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="none" clip-path="url(#c${i})"/>`
        : `<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size / 2}" fill="#8d8578"/>`
    } else {
      out += face
        ? `<image href="${face}" x="${x}" y="${y}" width="${size}" height="${size}" rx="8" preserveAspectRatio="none"/>`
        : `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="8" fill="#8d8578"/>`
    }
    out += `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="8" fill="url(#grad-slab)"/></g>`
  }
  // a sprig of foliage across the corner
  out += `<g opacity=".9" transform="translate(${W * 0.80} ${H * 0.52})">
    ${leaf(0, 0, 1.5, -20)}${leaf(-40, -60, 1.3, 10)}${leaf(30, -110, 1.1, -40)}${leaf(-10, -170, .9, 20)}
  </g>`
  return out
}

/* ---------- an open catalogue on a desk ---------- */

function libraryScene(r: () => number): string {
  let out = `<rect width="${W}" height="${H}" fill="url(#wall)"/>
    <rect y="${H * 0.52}" width="${W}" height="${H * 0.48}" fill="url(#floor)"/>`
  const bx = W * 0.14, by = H * 0.28, bw = W * 0.72, bh = H * 0.44
  out += `<ellipse cx="${W / 2}" cy="${by + bh + 24}" rx="${bw * 0.54}" ry="28" fill="#000" opacity=".18" filter="url(#soft)"/>`
  // two pages meeting at a spine
  out += `<path d="M${W / 2} ${by + 22} C${W * 0.36} ${by - 6} ${bx + 30} ${by + 4} ${bx} ${by + 26} L${bx} ${by + bh} C${bx + 40} ${by + bh - 20} ${W * 0.38} ${by + bh - 8} ${W / 2} ${by + bh + 10} Z" fill="#fbf8f2"/>`
  out += `<path d="M${W / 2} ${by + 22} C${W * 0.64} ${by - 6} ${bx + bw - 30} ${by + 4} ${bx + bw} ${by + 26} L${bx + bw} ${by + bh} C${bx + bw - 40} ${by + bh - 20} ${W * 0.62} ${by + bh - 8} ${W / 2} ${by + bh + 10} Z" fill="#f4f0e7"/>`
  // an image plate and text lines on the right page
  out += `<rect x="${W * 0.545}" y="${by + 56}" width="${bw * 0.34}" height="${bh * 0.42}" rx="3" fill="#a99a83"/>`
  for (let i = 0; i < 6; i++) {
    out += `<rect x="${W * 0.545}" y="${by + bh * 0.60 + i * 16}" width="${bw * (0.30 - r() * 0.08)}" height="5" rx="2.5" fill="#c5bdae"/>`
  }
  // text lines on the left page
  for (let i = 0; i < 9; i++) {
    out += `<rect x="${bx + 60}" y="${by + 60 + i * 20}" width="${bw * (0.30 - r() * 0.09)}" height="5" rx="2.5" fill="#cdc5b6"/>`
  }
  out += `<line x1="${W / 2}" y1="${by + 22}" x2="${W / 2}" y2="${by + bh + 10}" stroke="#9d9282" stroke-width="2" opacity=".5"/>`
  return out
}

/* ---------- pieces ---------- */

function slats(side: 'left' | 'right', horizon: number, r: () => number): string {
  const w = W * 0.16
  const x0 = side === 'left' ? 0 : W - w
  let out = `<rect x="${x0}" y="0" width="${w}" height="${horizon}" fill="#8a6f4e" opacity=".55"/>`
  const n = 9
  for (let i = 0; i < n; i++) {
    const x = x0 + (w / n) * i + 3
    out += `<rect x="${x}" y="0" width="${(w / n) * 0.52}" height="${horizon}" fill="#5c4630" opacity="${(0.30 + r() * 0.24).toFixed(2)}"/>`
  }
  return out
}

function vessel(x: number, baseY: number, scale: number, r: () => number): string {
  const w = 92 * scale, h = 110 * scale
  let out = `<ellipse cx="${x}" cy="${baseY + 8}" rx="${w * 0.7}" ry="12" fill="#000" opacity=".24" filter="url(#soft2)"/>`
  out += `<path d="M${x - w / 2} ${baseY - h} C${x - w / 2 - 16} ${baseY - h * 0.35} ${x - w / 2 + 6} ${baseY} ${x} ${baseY}
     C${x + w / 2 - 6} ${baseY} ${x + w / 2 + 16} ${baseY - h * 0.35} ${x + w / 2} ${baseY - h} Z" fill="#7f7160"/>`
  out += `<ellipse cx="${x}" cy="${baseY - h}" rx="${w / 2}" ry="10" fill="#6a5d4e"/>`
  // branches
  for (let i = 0; i < 5; i++) {
    const a = (-70 + i * 32 + r() * 12) * (Math.PI / 180)
    const len = 150 * scale + r() * 90
    const ex = x + Math.cos(a) * len * 0.55
    const ey = baseY - h - Math.abs(Math.sin(a)) * len
    out += `<path d="M${x} ${baseY - h} Q${x + (ex - x) * 0.4} ${baseY - h - len * 0.5} ${ex} ${ey}" stroke="#5d5344" stroke-width="${3 * scale}" fill="none" stroke-linecap="round"/>`
    out += leaf(ex, ey, scale * 0.8, (a * 180) / Math.PI)
  }
  return out
}

function leaf(x: number, y: number, scale: number, rot: number): string {
  const w = 26 * scale, h = 52 * scale
  return `<ellipse cx="${x}" cy="${y}" rx="${w / 2}" ry="${h / 2}" fill="#5a6b4c" opacity=".9" transform="rotate(${rot.toFixed(0)} ${x} ${y})"/>`
}

function plant(x: number, baseY: number, scale: number): string {
  let out = `<rect x="${x - 34 * scale}" y="${baseY}" width="${68 * scale}" height="${70 * scale}" rx="8" fill="#6e6152"/>`
  for (let i = 0; i < 7; i++) {
    const a = -150 + i * 25
    const len = 150 * scale
    const ex = x + Math.cos((a * Math.PI) / 180) * len * 0.6
    const ey = baseY - Math.abs(Math.sin((a * Math.PI) / 180)) * len
    out += `<path d="M${x} ${baseY} Q${(x + ex) / 2} ${baseY - len * 0.7} ${ex} ${ey}" stroke="#4f6042" stroke-width="${5 * scale}" fill="none" stroke-linecap="round"/>`
    out += leaf(ex, ey, scale, a + 90)
  }
  return out
}

/* Multiply a hex colour toward light or dark. */
function shade(hex: string, factor: number): string {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  if (!m) return hex
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  const [r, g, b] = [1, 2, 3].map((i) => clamp(parseInt(m[i], 16) * factor))
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
}
