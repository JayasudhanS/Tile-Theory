import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import '../src/config.js'
import { generateImage, imageAiStatus } from '../src/ai/imageGen.js'

/*
  TT VIRTUAL SHOWROOM — making the four rooms.

    npx tsx scripts/generate-showroom.ts                 every room
    npx tsx scripts/generate-showroom.ts living kitchen  just those
    npx tsx scripts/generate-showroom.ts --reprocess     redo the finishing
                                                         from the kept
                                                         originals, no AI call
    REALESRGAN_BIN=… npx tsx scripts/generate-showroom.ts --reprocess --hd
                                                         and make the sharp
                                                         2x versions too

  The showroom is four 360° panoramas joined by doorways. They are made ONCE,
  here, through the app's own image integration (ai/imageGen.ts — the same
  model, key, retries and error handling as every mockup), and shipped with
  the app as static assets: a showroom room is the app's own furniture, like
  the scene art in frontend/src/assets, not catalogue content an admin edits.

  ── WHAT A PROMPT DOES NOT GUARANTEE ───────────────────────────────────────

  Asking for an "equirectangular panorama" gets a 2:1 picture drawn in that
  projection, usually convincingly — but nothing promises that its left and
  right edges meet, or that the top and bottom rows pinch cleanly to a point.
  So every picture is FINISHED and MEASURED here before it is used:

    · the wrap seam is blended — the colour step between the two edges is
      shared out across a narrow band either side, so they meet;
    · the poles are eased to the average of their rows, so looking straight
      up or down shows a quiet ceiling and floor rather than a swirl;
    · the seam is scored before and after against the picture's own
      column-to-column change, and a picture whose seam is still a visible
      step is reported, not shipped silently.

  The originals are kept in backend/.data/showroom-raw (gitignored), so the
  finishing can be changed and re-run without paying for a picture twice.

  ── SHARPER THAN THE MODEL DRAWS (--hd) ────────────────────────────────────

  The model's largest 2:1 picture is 3824 px round the whole room — about 10
  pixels a degree, where an iPad's screen wants nearer 25. So each finished
  panorama is also upscaled with Real-ESRGAN (realesrgan-ncnn-vulkan, the
  realesrgan-x4plus photo model; REALESRGAN_BIN points at the executable): 4x
  on the GPU, then down to 2x with Lanczos, which is cleaner than a 2x model.
  The picture is padded with its OWN opposite edges first, so the upscaler
  sees the seam as the continuous surface it is and the join stays invisible.
  The result is `<id>-hd.webp`, which the viewer swaps in where you stand.
*/

const HERE = dirname(fileURLToPath(import.meta.url))
const RAW_DIR = join(HERE, '..', '.data', 'showroom-raw')
const OUT_DIR = join(HERE, '..', '..', 'frontend', 'src', 'assets', 'showroom')

/* Every room shares one brief for HOW it is drawn; each says WHAT is in it. */
const PROJECTION = [
  'A single seamless 360-degree equirectangular panorama photograph (2:1), as captured by a professional',
  'interior 360 camera on a tripod at standing eye height (1.5 m) in the middle of the room.',
  'Full sphere: the horizon line is exactly at the vertical middle of the image; the ceiling fills the top band',
  'and the floor fills the bottom band, both with natural equirectangular curvature; vertical lines stay vertical.',
  'The left and right edges of the image are the same direction and must join seamlessly.',
  'Photorealistic, high-end architectural interior photography, natural white balance, no people, no text,',
  'no watermarks, no logos, no visible camera or tripod.',
].join(' ')

const TILE_TRUTH = [
  'The tiles are the hero material and must look like real porcelain or ceramic tiles at true scale:',
  'clean straight grout joints of 2–3 mm, consistent tile size across the whole surface, correct perspective',
  'foreshortening, subtle realistic reflections — never a stretched or blurred texture.',
].join(' ')

interface RoomBrief {
  id: string
  name: string
  prompt: string
  /*
    A SECOND PLACE TO STAND in a room already made: that room's panorama is
    sent as the reference image and the brief describes where the camera
    moved to. Nothing makes a second picture geometrically exact, so the brief
    names what must now be behind the camera — without that, things that
    should be over your shoulder simply vanish.
  */
  from?: string
  /*
    WHAT THIS ROOM LOOKS LIKE FROM NEXT DOOR. A room glimpsed through a
    doorway in another panorama has already been drawn; walking through that
    doorway into a different-looking room breaks the house. So the glimpse —
    a perspective view out of the neighbour's panorama, looking at the door —
    is sent as the reference, and the room is made to match it.
  */
  seenFrom?: { room: string; u: number }
  /*
    Rooms whose overview cards are sent as further references, in this order,
    after any glimpse — so a room set in the showroom hall looks like the
    room it leads into.
  */
  cards?: string[]
  /** A second place in a space that already has its card on the overview. */
  noCard?: boolean
  /** How the overview card is framed, when the default misses the point. */
  cardView?: CardView
}

/*
  THE HOUSE. One home, four rooms, joined by real doorways — and the doorways
  are placed in the brief at known directions, so the arrows that lead
  through them can be set where the openings actually are. Image centre is
  straight ahead; the left quarter is 90° to the left, the right quarter 90°
  to the right.
*/
const ROOMS: RoomBrief[] = [
  {
    id: 'living',
    name: 'Living Room',
    prompt: [
      'A premium contemporary Indian living room, about 6 m by 5 m, 3 m ceiling.',
      'Floor: large-format 1200x1200 mm polished warm-ivory marble-look porcelain tiles laid straight,',
      'with matching tiled skirting where the floor meets the walls.',
      'Straight ahead (image centre): a TV feature wall clad in large-format 600x1200 mm matt',
      'stone-look tiles in warm greige, with a low walnut TV unit and a slim wall-mounted television.',
      'Facing it, behind the camera (at the left and right edges of the image): a cream boucle sofa with cushions.',
      'Two accent chairs, a round travertine coffee table, a jute rug that leaves most of the tiled floor visible.',
      'Tall windows with sheer linen curtains letting in soft natural daylight; warm cove lighting in a',
      'gypsum ceiling with recessed downlights; indoor plants (fiddle-leaf fig, areca palm); brass accents.',
      'At the left quarter of the image (90 degrees left of centre): a wide open doorway with no door,',
      'showing a glimpse of a kitchen beyond. At the right quarter of the image (90 degrees right of centre):',
      'an open doorway leading to a short corridor towards a bedroom.',
    ].join(' '),
  },
  {
    id: 'kitchen',
    name: 'Kitchen',
    seenFrom: { room: 'living', u: 0.243 },
    prompt: [
      'A premium contemporary kitchen, about 5 m by 4.5 m, 3 m ceiling.',
      'Floor: large-format 800x800 mm matt light-grey concrete-look porcelain tiles laid straight.',
      'Reference image 1 shows THIS kitchen as glimpsed through its doorway from the living room: match it',
      'exactly — the same handleless warm-grey/taupe flat-panel cabinets, the same grey stone island with two',
      'oak-and-rattan bar stools, the same brass dome pendant lights, the same tall window, the same warm',
      'under-cabinet lighting and the same light-grey floor tiles.',
      'Straight ahead (image centre): the cabinet run with a white quartz countertop, an undermount sink with a',
      'brushed-brass faucet under the window, and a full-height backsplash of glossy white 75x300 mm subway',
      'tiles laid in a herringbone pattern.',
      'The grey stone island with its two bar stools in the middle of the room, in front of the camera.',
      'Built-in stainless-steel oven, induction hob, chimney hood and a tall integrated refrigerator.',
      'Pendant lights over the island, under-cabinet task lighting, soft daylight from the window.',
      'At the right quarter of the image (90 degrees right of centre): a wide open doorway with no door,',
      'showing a glimpse of the living room with its ivory tiled floor beyond.',
    ].join(' '),
  },
  {
    id: 'bedroom',
    name: 'Bedroom',
    prompt: [
      'A premium calm contemporary bedroom, about 5 m by 4.5 m, 3 m ceiling.',
      'Floor: large-format 600x1200 mm wood-look porcelain plank tiles in light natural oak, laid straight.',
      'Straight ahead (image centre): a king-size upholstered bed in oatmeal linen with layered bedding and',
      'bedside tables with ceramic lamps, against a feature wall of 600x1200 mm matt warm-beige stone-look tiles',
      'with a soft wall-washer light above. Behind the camera (at the left and right edges of the image): a full-height',
      'wardrobe in light oak with a dressing mirror. Floor-to-ceiling windows with sheer and blackout curtains,',
      'soft morning daylight, a reading chair with a plant, cove lighting in the ceiling.',
      'At the left quarter of the image (90 degrees left of centre): an open doorway to a corridor leading to',
      'the living room. At the right quarter of the image (90 degrees right of centre): an open doorway with',
      'no door showing a glimpse of an en-suite bathroom with marble-look tiles.',
    ].join(' '),
  },
  {
    id: 'bathroom',
    name: 'Bathroom',
    prompt: [
      'A luxury en-suite bathroom, about 4 m by 3.5 m, 2.8 m ceiling.',
      'Floor: 600x600 mm matt charcoal stone-look porcelain tiles laid straight.',
      'Walls: full-height 600x1200 mm white Calacatta marble-look porcelain tiles with grey veining, laid vertically.',
      'Straight ahead (image centre): a walk-in shower behind a frameless clear glass partition, with a',
      'rain shower head, a recessed niche and a linear floor drain; the shower floor in the same charcoal tiles.',
      'Behind the camera (at the left and right edges of the image): a floating walnut vanity with a white vessel',
      'washbasin, a brushed-brass faucet and a large backlit mirror. A wall-hung toilet beside the vanity.',
      'Soft daylight from a frosted window, warm LED strips and recessed downlights, realistic reflections on the',
      'glass and the polished fixtures, folded towels and a small plant.',
      'At the left quarter of the image (90 degrees left of centre): an open doorway leading back to the bedroom,',
      'showing a glimpse of its wood-look tiled floor.',
    ].join(' '),
  },
]

const MOVED = [
  'Reference image 1 is a 360-degree equirectangular panorama of a room. Produce a new 360-degree',
  'equirectangular panorama (2:1) of EXACTLY the same room — identical architecture, ceiling and lighting,',
  'identical furniture, decor, curtains and doorways, and identical tiles on every surface at the same size —',
  'with only the camera position changed as described. Keep the same compass: whatever was at the image',
  'centre is still towards the image centre. Horizon exactly at the vertical middle; the left and right edges',
  'join seamlessly. Photorealistic, no people, no text.',
].join(' ')

const VIEWPOINTS: RoomBrief[] = [
  {
    id: 'living-tv', name: 'Living Room · TV wall', from: 'living',
    prompt: [
      'The camera has moved 2.5 metres straight forward, towards the TV feature wall, still at 1.5 m eye height.',
      'The TV wall, TV unit and shelving are now closer and larger at the image centre; the kitchen doorway is',
      'now further back on the left and the corridor doorway further back on the right.',
      'Behind the camera, visible near the left and right edges of the image: the round travertine coffee table',
      'standing on the jute rug, the two green accent chairs either side of it, and the cream sofa beyond them.',
    ].join(' '),
  },
  {
    id: 'kitchen-island', name: 'Kitchen · by the ovens', from: 'kitchen',
    prompt: [
      'The camera has moved 2.5 metres to the left, to stand near the tall oven units, still at 1.5 m eye height.',
      'The grey stone island with its two bar stools is now to the right of the image centre, seen from its end;',
      'the sink window and herringbone backsplash are still ahead; the ovens and hob are close on the left.',
      'The open doorway to the living room is now further away, behind and to the right.',
    ].join(' '),
  },
  {
    id: 'bedroom-window', name: 'Bedroom · by the window', from: 'bedroom',
    prompt: [
      'The camera has moved 2 metres towards the floor-to-ceiling windows and the reading chair, which were',
      'ahead and to the left; it now stands beside the reading chair, still at 1.5 m eye height.',
      'The bed with its tiled feature wall is now to the right of the image centre and closer; the windows are close',
      'on the left; the doorway to the en-suite bathroom is further away on the right; the wardrobe is behind.',
    ].join(' '),
  },
]

/* ------------------------------------------------------------- finishing */

type Raw = { data: Buffer; width: number; height: number; channels: number }

/** Mean colour step across the wrap seam, relative to an ordinary column step. */
function seamScore({ data, width: W, height: H, channels: C }: Raw): number {
  let seam = 0
  let normal = 0
  let n = 0
  for (let y = 0; y < H; y++) {
    const row = y * W * C
    for (let c = 0; c < 3; c++) {
      seam += Math.abs(data[row + c]! - data[row + (W - 1) * C + c]!)
      /* An ordinary neighbouring pair, sampled across the width. */
      const x = 1 + ((y * 7919) % (W - 2))
      normal += Math.abs(data[row + x * C + c]! - data[row + (x + 1) * C + c]!)
      n++
    }
  }
  return (seam / n) / Math.max(0.5, normal / n)
}

/*
  The seam, closed. The colour difference between the first and last column
  is measured per row (smoothed down the image, so one noisy row does not
  streak), and half of it is added on one side and taken off the other,
  fading out across a band — so at the seam itself both edges reach the same
  colour, and a few percent of the width away nothing has changed.
*/
function closeSeam(raw: Raw) {
  const { data, width: W, height: H, channels: C } = raw
  const band = Math.round(W * 0.035)
  const diff = new Float32Array(H * 3)
  for (let y = 0; y < H; y++) {
    for (let c = 0; c < 3; c++) diff[y * 3 + c] = data[y * W * C + c]! - data[y * W * C + (W - 1) * C + c]!
  }
  const R = 6
  const smooth = new Float32Array(H * 3)
  for (let y = 0; y < H; y++) {
    for (let c = 0; c < 3; c++) {
      let s = 0
      let k = 0
      for (let d = -R; d <= R; d++) {
        const yy = Math.min(H - 1, Math.max(0, y + d))
        s += diff[yy * 3 + c]!
        k++
      }
      smooth[y * 3 + c] = s / k
    }
  }
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < band; x++) {
      const w = (1 - x / band) ** 2
      const xr = W - 1 - x
      for (let c = 0; c < 3; c++) {
        const half = smooth[y * 3 + c]! / 2
        const l = y * W * C + x * C + c
        const r = y * W * C + xr * C + c
        data[l] = clamp(data[l]! - half * w)
        data[r] = clamp(data[r]! + half * w)
      }
    }
  }
}

/*
  The poles, eased. Every pixel of the top row is the same point straight up,
  so any detail there becomes a pinwheel in the viewer. The top and bottom few
  percent fade towards the average colour of the rows they start from.
*/
function easePoles(raw: Raw) {
  const { data, width: W, height: H, channels: C } = raw
  const p = Math.round(H * 0.07)
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  for (const top of [true, false]) {
    const mean = [0, 0, 0]
    const rows = Math.max(1, Math.round(p / 3))
    for (let k = 0; k < rows; k++) {
      const y = top ? k : H - 1 - k
      for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) mean[c]! += data[y * W * C + x * C + c]!
    }
    for (let c = 0; c < 3; c++) mean[c] = mean[c]! / (rows * W)
    for (let k = 0; k < p; k++) {
      const y = top ? k : H - 1 - k
      const t = ((p - k) / p) ** 2
      for (let x = 0; x < W; x++) {
        for (let c = 0; c < 3; c++) {
          const i = y * W * C + x * C + c
          data[i] = clamp(data[i]! + (mean[c]! - data[i]!) * t)
        }
      }
    }
  }
}

/*
  The card on the showroom's first page: a real perspective view out of the
  panorama — reprojected, not cropped, so its walls are straight the way a
  photograph's are.
*/
interface CardView { u?: number; hfov?: number; pitch?: number }

async function previewOf(raw: Raw, out: string, view: CardView = {}): Promise<void> {
  await sharp(perspective(raw, view.u ?? 0.5, view.hfov ?? 100, view.pitch ?? -4), { raw: { width: 1200, height: 800, channels: 3 } })
    .webp({ quality: 80 }).toFile(out)
}

function perspective(raw: Raw, yawFraction: number, hfovDeg: number, pitchDeg = -4): Buffer {
  const { data, width: W, height: H, channels: C } = raw
  const w = 1200
  const h = 800
  const hfov = (hfovDeg * Math.PI) / 180
  const tx = Math.tan(hfov / 2)
  const ty = tx * (h / w)
  const pitch = (pitchDeg * Math.PI) / 180
  const pixels = Buffer.alloc(w * h * 3)
  const centre = yawFraction * 2 * Math.PI
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = ((2 * (i + 0.5)) / w - 1) * tx
      const y = (1 - (2 * (j + 0.5)) / h) * ty
      /* Pitch about the camera's own sideways axis, then out along the yaw. */
      const z1 = Math.cos(pitch) - y * Math.sin(pitch)
      const y1 = Math.sin(pitch) + y * Math.cos(pitch)
      const lon = centre + Math.atan2(x, z1)
      const lat = Math.atan2(y1, Math.hypot(x, z1))
      let u = (lon / (2 * Math.PI)) * W
      u = ((u % W) + W) % W
      const v = Math.min(H - 1.001, Math.max(0, (0.5 - lat / Math.PI) * H))
      const x0 = Math.floor(u)
      const y0 = Math.floor(v)
      const fx = u - x0
      const fy = v - y0
      const x1 = (x0 + 1) % W
      const y1i = Math.min(H - 1, y0 + 1)
      for (let c = 0; c < 3; c++) {
        const a = data[y0 * W * C + x0 * C + c]!
        const b = data[y0 * W * C + x1 * C + c]!
        const d = data[y1i * W * C + x0 * C + c]!
        const e = data[y1i * W * C + x1 * C + c]!
        pixels[(j * w + i) * 3 + c] = Math.round((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy)
      }
    }
  }
  return pixels
}

/* The 2x version, made from the finished panorama (see "SHARPER THAN THE MODEL DRAWS"). */
async function upscale(id: string, raw: Raw) {
  const bin = process.env.REALESRGAN_BIN
  if (!bin || !existsSync(bin)) {
    throw new Error('Set REALESRGAN_BIN to realesrgan-ncnn-vulkan(.exe) to make the HD panoramas.')
  }
  const { width: W, height: H } = raw
  const P = 64
  const asRaw = { raw: { width: W, height: H, channels: 3 as const } }
  const strip = (left: number) => sharp(raw.data, asRaw).extract({ left, top: 0, width: P, height: H }).png().toBuffer()
  const dir = join(tmpdir(), `tt-showroom-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  const input = join(dir, `${id}-in.png`)
  const output = join(dir, `${id}-x4.png`)
  try {
    await sharp({ create: { width: W + P * 2, height: H, channels: 3, background: '#000' } })
      .composite([
        { input: await strip(W - P), left: 0, top: 0 },
        { input: await sharp(raw.data, asRaw).png().toBuffer(), left: P, top: 0 },
        { input: await strip(0), left: W + P, top: 0 },
      ])
      .png().toFile(input)
    execFileSync(bin, ['-i', input, '-o', output, '-n', 'realesrgan-x4plus', '-s', '4', '-f', 'png'], { stdio: 'ignore' })
    await sharp(output, { limitInputPixels: false })
      .extract({ left: P * 4, top: 0, width: W * 4, height: H * 4 })
      .resize(W * 2, H * 2, { kernel: 'lanczos3' })
      .webp({ quality: 88, effort: 5 })
      .toFile(join(OUT_DIR, `${id}-hd.webp`))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function finish(id: string, original: Buffer, card = true, cardView?: CardView, hd = false) {
  /* Sizes come in 16-pixel steps, so the largest is 3824x1904 — a hair over 2:1;
     a sphere needs exactly 2:1, and a fraction of a percent of height is
     the cheapest place to make that true. */
  const meta = await sharp(original).metadata()
  const W = meta.width!
  const { data, info } = await sharp(original).removeAlpha().resize(W, Math.round(W / 2), { fit: 'fill' })
    .raw().toBuffer({ resolveWithObject: true })
  const raw: Raw = { data, width: info.width, height: info.height, channels: info.channels }
  const ratio = raw.width / raw.height
  const before = seamScore(raw)
  closeSeam(raw)
  easePoles(raw)
  const after = seamScore(raw)

  const pano = join(OUT_DIR, `${id}.webp`)
  await sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels as 3 } })
    .webp({ quality: 86, effort: 5 }).toFile(pano)
  /* Only a room's first place has a card on the overview. */
  if (card) await previewOf(raw, join(OUT_DIR, `${id}-card.webp`), cardView)

  if (hd) await upscale(id, raw)

  const ok = Math.abs(ratio - 2) < 0.001 && after < 2
  console.log(`  ${id.padEnd(9)} ${raw.width}x${raw.height}  ratio ${ratio.toFixed(3)}  ` +
    `seam ${before.toFixed(2)} → ${after.toFixed(2)} (1.0 = an ordinary column step)  ${ok ? 'OK' : 'CHECK THIS ONE'}`)
}

/* ------------------------------------------------------------------- run */

const args = process.argv.slice(2)
const reprocess = args.includes('--reprocess')
const hd = args.includes('--hd')
const wanted = args.filter((a) => !a.startsWith('--'))
/*
  THE SHOWROOM ITSELF — a large, open-plan flagship, not a room.

  Laid out like a real tile flagship (and the owner's reference picture): a
  reception rotunda in the middle, and the floor opening off it in every
  direction — a Tiles Collection gallery, and three wings of furnished room
  collections (Living & Dining, Kitchen & Bath, Bedroom Suites). Long
  sightlines, partitions and columns rather than four walls: there is always
  somewhere else worth walking to in view.

  One look throughout, written once: warm 3000 K light with a track spot on
  every display, warm LED coves, backlit signage pylons, polished marble-look
  floors. The arrows are the app's, so the floor itself carries no markings.

  Made in order: reception first; then every other place from the view of
  its opening out of reception (so walking through it is continuous) plus the
  cards of the rooms its sets must match (so the set you step into IS the
  room you arrive in).
*/
const SHOWROOM_LOOK = [
  'A premium flagship tile and stone showroom of about 2,000 square metres, designed by a top retail architect.',
  'OPEN PLAN WITH DEPTH: not a box room — zones open off one another through wide openings, partitions and',
  'columns, with long sightlines into further lit displays in the distance.',
  'Floor: polished 1200x1200 mm greige marble-look porcelain tiles with slim borders of black Marquina-look tile;',
  'no arrows, symbols or markings on the floor.',
  'Lighting: warm 3000 K, layered and professional — black track spotlights aimed at every display, warm LED cove',
  'lighting in the ceiling recesses, softly backlit signs, gentle reflections in the polished floor, no harsh glare.',
  'Signage: tall matt-black pylons with crisp white lettering and a simple line icon, spelled exactly as given.',
  'Planters with tall indoor plants. No people.',
].join(' ')

/* A wing of furnished room displays, the same way round every time. */
const WING = [
  'an aisle about 20 m long with furnished, open-fronted room displays on both sides, each a complete little',
  'room about 5 m wide, separated by slim black partitions, each with its own small black pylon sign.',
].join(' ')
const WING_END = [
  'Straight ahead (image centre): the aisle continuing into the distance to more lit displays.',
  'Behind the camera (at the left and right edges of the image): the wide opening back to the reception rotunda.',
].join(' ')

const SHOWROOM: RoomBrief[] = [
  {
    id: 'showroom-lobby', name: 'Reception',
    /* Wide and a little raised, so the card holds the brand column and its rotunda. */
    cardView: { u: 0.5, hfov: 110, pitch: 14 },
    prompt: [
      SHOWROOM_LOOK,
      'The camera stands in the central reception rotunda.',
      'Straight ahead (image centre): a curved reception desk of white marble-look porcelain with a warm LED',
      'underglow, in front of a tall cylindrical column clad in dark Marquina-look marble slabs and fluted walnut,',
      'with the words "TILE THEORY" in large brushed-brass letters and a square tile-grid logo mounted on it.',
      'Above: a circular ceiling recess with a warm LED cove and a sculptural chandelier of interlocking light rings.',
      'A large circular inlay of black and greige marble-look tiles on the floor around the desk.',
      'At the left quarter of the image (90 degrees left of centre): a wide opening into the Living & Dining wing, a',
      'furnished living room display visible beyond, marked by a pylon reading "Living & Dining".',
      'Between that and the centre (about 45 degrees left): a wide opening into the tile gallery, with rows of',
      'large slabs and sample boards visible beyond, marked by a pylon reading "Tiles Collection".',
      'About 45 degrees right of centre: a wide opening into the Kitchen & Bath wing, a furnished kitchen display',
      'visible beyond, marked by a pylon reading "Kitchen & Bath".',
      'At the right quarter of the image (90 degrees right of centre): a wide opening into the Bedroom Suites wing,',
      'a furnished bedroom display visible beyond, marked by a pylon reading "Bedroom Suites".',
      'Behind the camera (at the left and right edges of the image): a full-height glass shopfront with entrance',
      'doors and soft daylight, and a small waiting lounge with two armchairs.',
    ].join(' '),
  },
  {
    id: 'showroom-gallery', name: 'Tiles Collection', seenFrom: { room: 'showroom-lobby', u: 0.34 }, noCard: true,
    prompt: [
      'Reference image 1 shows THIS gallery as glimpsed from the reception rotunda: match its displays, finishes',
      'and lighting.',
      SHOWROOM_LOOK,
      'The camera stands in the middle of the Tiles Collection gallery, a long hall about 24 m deep.',
      'Straight ahead (image centre) the gallery runs away into the distance between displays, ending at a',
      'feature wall of one huge book-matched Calacatta marble-look slab, lit from above.',
      'On the left: a row of large-format 1600x3200 mm slabs standing on slim black easels — white Calacatta,',
      'warm travertine, black Marquina, grey stone, onyx — each under its own spotlight.',
      'On the right: long walls of framed tile sample boards in neat grids — marble-look, wood-look, terrazzo,',
      'patterned encaustic, subway, mosaic, outdoor anti-skid — with small plain labels, and low display counters',
      'of tile chips and swatch books in front, with two consultation tables and chairs.',
      'Exactly two signs in this gallery: a pylon reading "Slabs" beside the slab row on the left, and a pylon',
      'reading "Sample Boards" beside the sample walls on the right. No other lettering anywhere.',
      'Behind the camera (at the left and right edges of the image): the wide opening back to the reception',
      'rotunda, its marble column and ring chandelier visible.',
    ].join(' '),
  },
  {
    id: 'showroom-living-wing', name: 'Living & Dining', seenFrom: { room: 'showroom-lobby', u: 0.165 }, noCard: true,
    cards: ['living'],
    prompt: [
      'Reference image 1 shows THIS wing as glimpsed from the reception rotunda: match its finishes and lighting.',
      'Reference image 2 shows the finished living room that the living room display must reproduce faithfully.',
      SHOWROOM_LOOK,
      `The camera stands in the aisle of the Living & Dining wing, ${WING}`,
      'At the left quarter of the image (90 degrees left of centre): the LIVING ROOM display, exactly like reference',
      'image 2, sign "Living Room".',
      'At the right quarter of the image (90 degrees right of centre): a DINING ROOM display — a six-seat walnut',
      'table, a linear pendant light, a tiled stone-look feature wall — sign "Dining".',
      'About 40 degrees left of centre, further along: a POOJA ROOM display — white marble-look tiles, a carved',
      'brass-accented shrine niche, warm diyas — sign "Pooja Room".',
      'About 40 degrees right of centre, further along: a HOME STUDY display — oak desk, bookshelves, a terrazzo-look',
      'tiled floor — sign "Study".',
      WING_END,
    ].join(' '),
  },
  {
    id: 'showroom-kitchen-wing', name: 'Kitchen & Bath', seenFrom: { room: 'showroom-lobby', u: 0.65 }, noCard: true,
    cards: ['kitchen', 'bathroom'],
    prompt: [
      'Reference image 1 shows THIS wing as glimpsed from the reception rotunda: match its finishes and lighting.',
      'Reference image 2 shows the finished kitchen and reference image 3 the finished bathroom that the kitchen and',
      'bathroom displays must reproduce faithfully.',
      SHOWROOM_LOOK,
      `The camera stands in the aisle of the Kitchen & Bath wing, ${WING}`,
      'At the left quarter of the image (90 degrees left of centre): the KITCHEN display, exactly like reference',
      'image 2, sign "Kitchen".',
      'At the right quarter of the image (90 degrees right of centre): the BATHROOM display, exactly like reference',
      'image 3, sign "Bathroom".',
      'About 40 degrees left of centre, further along: a POWDER ROOM display — a fluted green-tiled wall, a',
      'stone vessel basin, a round brass mirror — sign "Powder Room".',
      'About 40 degrees right of centre, further along: a UTILITY and LAUNDRY display — white cabinets, a',
      'patterned encaustic-look floor — sign "Utility".',
      WING_END,
    ].join(' '),
  },
  {
    id: 'showroom-bedroom-wing', name: 'Bedroom Suites', seenFrom: { room: 'showroom-lobby', u: 0.83 }, noCard: true,
    cards: ['bedroom'],
    prompt: [
      'Reference image 1 shows THIS wing as glimpsed from the reception rotunda: match its finishes and lighting.',
      'Reference image 2 shows the finished bedroom that the master bedroom display must reproduce faithfully.',
      SHOWROOM_LOOK,
      `The camera stands in the aisle of the Bedroom Suites wing, ${WING}`,
      'At the left quarter of the image (90 degrees left of centre): the MASTER BEDROOM display, exactly like',
      'reference image 2, sign "Master Bedroom".',
      'At the right quarter of the image (90 degrees right of centre): a KIDS BEDROOM display — playful pastel',
      'patterned floor tiles, twin beds, a study corner — sign "Kids Room".',
      'About 40 degrees left of centre, further along: a WALK-IN WARDROBE display — oak wardrobes, a',
      'herringbone wood-look tiled floor — sign "Wardrobe".',
      'About 40 degrees right of centre, further along: a BALCONY display — anti-skid outdoor stone-look tiles,',
      'planters, a swing chair, a painted sky backdrop — sign "Balcony".',
      WING_END,
    ].join(' '),
  },
]

const ALL = [...ROOMS, ...VIEWPOINTS, ...SHOWROOM]
const rooms = wanted.length ? ALL.filter((r) => wanted.includes(r.id)) : ALL

mkdirSync(RAW_DIR, { recursive: true })
mkdirSync(OUT_DIR, { recursive: true })

if (!reprocess) {
  const status = imageAiStatus()
  /* Only the 2.x OpenAI models take a 2:1 size; anything else would be
     cropped or padded into something that is not a panorama at all. */
  if (status.provider !== 'openai' || !/^gpt-image-(2|[3-9])/.test(status.model ?? '')) {
    console.error(`Panoramas need an OpenAI gpt-image-2.x model; this is ${status.provider ?? 'nothing'} / ${status.model ?? '—'}.`)
    process.exit(1)
  }
  console.log(`Generating ${rooms.length} panorama(s) with ${status.model} — about a minute each.`)
  /* A panorama is a big picture; give it longer than a mockup gets. */
  process.env.IMAGE_AI_TIMEOUT_MS = process.env.IMAGE_AI_TIMEOUT_MS_SHOWROOM ?? '300000'
}

let failed = 0
for (const room of rooms) {
  const rawPath = join(RAW_DIR, `${room.id}.webp`)
  try {
    if (!reprocess) {
      const t0 = Date.now()
      /* A second viewpoint works from the first one's original, at a size the
         edit endpoint takes comfortably. */
      const glimpse = async (from: string, u: number) => {
        const { data, info } = await sharp(readFileSync(join(RAW_DIR, `${from}.webp`))).removeAlpha().raw()
          .toBuffer({ resolveWithObject: true })
        const view = perspective({ data, width: info.width, height: info.height, channels: info.channels }, u, 70)
        return sharp(view, { raw: { width: 1200, height: 800, channels: 3 } }).jpeg({ quality: 90 }).toBuffer()
      }
      const images = room.seenFrom
        ? [{ data: await glimpse(room.seenFrom.room, room.seenFrom.u), mime: 'image/jpeg' as const, label: `room seen from ${room.seenFrom.room}` }]
        : room.from
        ? [{
            data: await sharp(readFileSync(join(RAW_DIR, `${room.from}.webp`))).resize(2048, 1024).jpeg({ quality: 90 }).toBuffer(),
            mime: 'image/jpeg' as const,
            label: `room panorama ${room.from}`,
          }]
        : []
      for (const card of room.cards ?? []) {
        images.push({
          data: await sharp(readFileSync(join(OUT_DIR, `${card}-card.webp`))).jpeg({ quality: 90 }).toBuffer(),
          mime: 'image/jpeg' as const,
          label: `room set ${card}`,
        })
      }
      const out = await generateImage({
        prompt: room.from ? `${MOVED} ${TILE_TRUTH} ${room.prompt}` : `${PROJECTION} ${TILE_TRUTH} ${room.prompt}`,
        images,
        aspect: '2:1',
        /* 3824x1904 (rounded to 16s), the largest 2:1 the model allows — inside a sphere the
           view is a fraction of this, so every pixel is spent. */
        megapixels: 7.37,
        quality: 'high',
      })
      writeFileSync(rawPath, out.data)
      console.log(`  ${room.id}: ${out.model}, ${Math.round((Date.now() - t0) / 1000)}s`)
    } else if (!existsSync(rawPath)) {
      console.log(`  ${room.id}: no original kept — generate it first`)
      continue
    }
    await finish(room.id, readFileSync(rawPath), !room.from && !room.noCard, room.cardView, hd)
  } catch (err) {
    failed++
    console.error(`  ${room.id}: FAILED — ${(err as Error).message}`)
  }
}
process.exit(failed ? 1 : 0)
