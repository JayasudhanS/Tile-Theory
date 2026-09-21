/*
  Server-side tile face — the same visual language as the frontend's TileImage, so
  a product looks like itself on screen, in the PDF and on the client's phone.

  Drawn with PDFKit primitives (no headless browser) and emitted as SVG for the
  landing page. Placeholder imagery, clearly marked as such in ARCHITECTURE.md;
  when real photography lands both consumers switch to the asset path.
*/

const BASE = {
  Beige: ['#dcccae', '#c6b18b'],
  Grey:  ['#a39f99', '#84807a'],
  White: ['#eeeae2', '#dcd6ca'],
  Black: ['#38352f', '#232019'],
  Green: ['#748a6b', '#576e51'],
}

function seedOf(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
function rngFrom(seed) {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

export function coloursFor(product) {
  return BASE[product.colour] ?? BASE.Grey
}

/** Draw a tile face into a PDFKit document at x,y,w,h. */
export function drawTileFace(doc, product, x, y, w, h) {
  const [c1, c2] = coloursFor(product)
  const r = rngFrom(seedOf(product.id))

  doc.save()
  doc.rect(x, y, w, h).clip()

  // Base gradient
  const grad = doc.linearGradient(x, y, x + w, y + h)
  grad.stop(0, c1).stop(1, c2)
  doc.rect(x, y, w, h).fill(grad)

  // Type-specific marks, matching the frontend's treatment.
  if (product.type === 'Marble') {
    for (let i = 0; i < 3; i++) {
      const vy = y + r() * h
      doc.moveTo(x - 5, vy)
        .bezierCurveTo(x + w * 0.3, vy + (r() - 0.5) * h * 0.35,
                       x + w * 0.6, vy + (r() - 0.5) * h * 0.35,
                       x + w + 5, vy + (r() - 0.5) * h * 0.25)
        .lineWidth(0.6 + r() * 1.8)
        .strokeOpacity(0.20 + r() * 0.22)
        .stroke('#ffffff')
    }
  } else if (product.type === 'Terrazzo') {
    for (let i = 0; i < 90; i++) {
      const cx = x + r() * w, cy = y + r() * h
      const rad = (w / 90) * (1 + r() * 4)
      const shade = r()
      const col = shade > 0.72 ? '#ffffff' : shade > 0.46 ? '#2a2620' : shade > 0.24 ? '#96785a' : '#6e826e'
      doc.circle(cx, cy, rad).fillOpacity(0.28 + r() * 0.3).fill(col)
    }
  } else if (product.type === 'Wood') {
    const lines = 16
    for (let i = 0; i < lines; i++) {
      const ly = y + (i + r() * 0.6) * (h / lines)
      doc.moveTo(x, ly)
        .quadraticCurveTo(x + w / 2, ly + (r() - 0.5) * 6, x + w, ly)
        .lineWidth(0.4 + r() * 1.1)
        .strokeOpacity(0.06 + r() * 0.10)
        .stroke('#241c12')
    }
  } else {
    // Stone / Concrete mottling
    for (let i = 0; i < 45; i++) {
      const cx = x + r() * w, cy = y + r() * h
      const rad = (w / 22) * (0.5 + r() * 2.2)
      const light = r() > 0.5
      doc.circle(cx, cy, rad).fillOpacity(0.05 + r() * 0.05).fill(light ? '#ffffff' : '#000000')
    }
  }

  // Structured relief grid
  if (/structur|rough/i.test(product.finish ?? '')) {
    const step = w / 8
    doc.strokeOpacity(0.06).lineWidth(0.5)
    for (let gx = x; gx <= x + w; gx += step) doc.moveTo(gx, y).lineTo(gx, y + h).stroke('#000000')
    for (let gy = y; gy <= y + h; gy += step) doc.moveTo(x, gy).lineTo(x + w, gy).stroke('#000000')
  }

  doc.restore()
  doc.fillOpacity(1).strokeOpacity(1)
}

/** SVG version of the same face, for the client's phone page. */
export function tileFaceSvg(product, size = 400) {
  const [c1, c2] = coloursFor(product)
  const seed = seedOf(product.id) % 9973
  /* Ids unique to the tile: several faces inline on one page (the client's
     share page) otherwise all resolve url(#g) to the FIRST face's gradient,
     and every tile takes the first tile's colour. */
  const uid = String(product.id).replace(/[^A-Za-z0-9_-]/g, '')
  let noise, scale
  switch (product.type) {
    case 'Marble':   noise = 'type="turbulence" baseFrequency="0.006 0.022" numOctaves="5"'; scale = 1.6; break
    case 'Wood':     noise = 'type="fractalNoise" baseFrequency="0.004 0.10" numOctaves="4"'; scale = 1.4; break
    case 'Concrete': noise = 'type="fractalNoise" baseFrequency="0.045" numOctaves="5"'; scale = 1.1; break
    case 'Terrazzo': noise = 'type="fractalNoise" baseFrequency="0.06" numOctaves="3"'; scale = 0.8; break
    default:         noise = 'type="fractalNoise" baseFrequency="0.028" numOctaves="5"'; scale = 1.5
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 420 420">
  <defs>
    <linearGradient id="g-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
    <filter id="t-${uid}"><feTurbulence ${noise} seed="${seed}" result="n"/>
      <feDiffuseLighting in="n" lighting-color="#fff" surfaceScale="${scale}"><feDistantLight azimuth="235" elevation="58"/></feDiffuseLighting>
    </filter>
  </defs>
  <rect width="420" height="420" fill="url(#g-${uid})"/>
  <g style="mix-blend-mode:overlay" opacity="0.5"><rect width="420" height="420" filter="url(#t-${uid})"/></g>
</svg>`
}
