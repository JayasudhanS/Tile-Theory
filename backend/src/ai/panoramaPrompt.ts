import type { ApiProduct } from '../repo/catalogue.js'
import type { RoomAnalysis } from './roomAnalysis.js'
import { floorCount } from './roomSpec.js'

/*
  THE 360° BRIEF — built for each room from what its own picture shows.

  One generic prompt for every room was part of why 360s drifted from the
  room they came from: a bathroom and a parking bay were asked for in the
  same words. This module writes the brief from the room's analysis
  (ai/roomAnalysis.ts), its category and its tiles, in separate parts:

    references   what each reference image is and how strongly to follow it
    projection   what a true equirectangular panorama is
    preserve     the things in the approved picture that must survive
    reconstruct  what to put on each unseen side, in this room's style
    category     what a room of this kind needs (a bathroom has fixtures…)
    tiles        each tile, where it goes, and how to copy it
    avoid        the negative prompt

  The OpenAI image API has no separate negative-prompt field, so 'avoid' is
  sent as its own clearly marked section of the one prompt; the parts are
  also returned separately so a run records exactly what was asked.

  PROMPT_VERSION changes whenever the wording changes, and every attempt
  records it (panorama_runs.prompt_version), so results can be compared
  version against version. Changing a prompt is prompt engineering, not
  training: no model learns anything from it.
*/

export const PROMPT_VERSION = 'pano-prompt-3'

export interface PanoramaBrief {
  version: string
  prompt: string
  parts: Record<'references' | 'projection' | 'preserve' | 'reconstruct' | 'category' | 'tiles' | 'avoid', string>
}

const PROJECTION = [
  'Produce ONE seamless 360-degree equirectangular panorama photograph, exactly 2:1, as captured by a professional',
  'interior 360 camera on a tripod at standing eye height in the middle of the room: 360 degrees across, 180 degrees',
  'top to bottom. The horizon is exactly at the vertical middle; the ceiling fills the top band and the floor the',
  'bottom band, both with natural equirectangular curvature; vertical lines stay vertical. The left and right edges',
  'are the same direction (directly behind the camera) and must join seamlessly: keep them to plain wall and floor,',
  'with no furniture, door, window or lamp cut by either edge. Straight lines stay straight, tile joints keep their',
  'true size from near to far; no fisheye close-ups. Photorealistic architectural interior photography.',
].join(' ')

/* What a room of each kind needs on the sides the picture does not show. */
const CATEGORY_GUIDE: [RegExp, string][] = [
  [/bath/i, 'A bathroom: continue it with the fixtures a bathroom has (vanity and mirror, WC, shower or bath, towel rail) in the same finishes, at real sizes against the walls; tiles run on to the corners.'],
  [/kitchen/i, 'A kitchen: continue the run of cabinets and worktop around the room in the same finish, with the appliances a kitchen has, at real heights; leave a clear tiled floor in the middle.'],
  [/bed/i, 'A bedroom: the bed against one wall, with bedside tables, a wardrobe and a window with soft daylight; quiet, uncluttered, in the same colours.'],
  [/living|lounge|family/i, 'A living room: seating against the walls, a media or feature wall, side tables, a rug that leaves most of the tiled floor in view, a window with daylight.'],
  [/dining/i, 'A dining room: a table and chairs well away from the camera, a sideboard, a pendant light over the table.'],
  [/park|garage|porch|car/i, 'A parking area or porch: open and uncluttered, any vehicle parked well away from the camera against a wall, gates or openings in the same architecture.'],
  [/office|study/i, 'A study: a desk against a wall, shelving, a chair, daylight from a window.'],
]

const sideLine = (label: string, said: string, fallback: string) => `- ${label}: ${said || fallback}`

export function buildPanoramaBrief(opts: {
  category: string
  description?: string
  analysis?: RoomAnalysis | null
  placed: { surface: string; product: ApiProduct; size?: string }[]
  /** Product ids whose photograph shows the tile already laid. */
  laid?: Set<string>
  /** Tiles whose one face is printed with a lattice of shapes: how many across and down. */
  motif?: Map<string, { nx: number; ny: number }>
  /** Reference images before the tile swatches (the layout and the photo). */
  offset?: number
  /** The room the 360° layout is drawn in; `known` when it is the mockup's own room, not an estimate. */
  room?: { widthM: number; depthM: number; heightM: number; known: boolean }
}): PanoramaBrief {
  const a = opts.analysis ?? null
  const laid = opts.laid ?? new Set<string>()
  const offset = opts.offset ?? 2

  const references = [
    'REFERENCE IMAGE 1 IS THE TILE LAYOUT OF THIS ROOM, already drawn as a 360-degree equirectangular panorama: the',
    "floor, walls and feature wall laid from the real tiles at their exact sizes, every joint in its correct place and",
    'curve for this projection. KEEP IT EXACTLY: do not move, resize, re-grid, recolour or redraw a tile or joint, do',
    "not change the horizon, the camera or the room's proportions. A 600 mm tile stays 600 mm all the way round.",
    '',
    'REFERENCE IMAGE 2 IS THE APPROVED PHOTOGRAPH OF THIS SAME ROOM — the primary visual reference. Straight ahead, at',
    'the centre of the panorama, is the view in reference image 2, with its feature wall. Reconstruct the rest of the',
    'room around it so that it is plainly the same room: do not stretch, mirror, repeat or tile reference image 2 to',
    'fill the sphere — build the unseen walls as new, continuous parts of the same space.',
  ].join('\n')

  const preserve = [
    'PRESERVE FROM REFERENCE IMAGE 2:',
    a?.summary ? `- The room: ${a.summary}` : '',
    a?.style ? `- Style: ${a.style}.` : '',
    a?.surfaces.floor ? `- Floor: ${a.surfaces.floor}.` : '',
    a?.surfaces.walls ? `- Walls: ${a.surfaces.walls}.` : '',
    a?.surfaces.featureWall ? `- Feature wall: ${a.surfaces.featureWall}.` : '',
    a?.surfaces.ceiling ? `- Ceiling: ${a.surfaces.ceiling}.` : '',
    a?.furniture.length ? `- Furniture, in place: ${a.furniture.map((f) => `${f.item} (${f.position})`).join('; ')}.` : '',
    a?.openings.length ? `- Windows and doors: ${a.openings.map((o) => `${o.kind} on the ${o.wall} wall${o.note ? ` — ${o.note}` : ''}`).join('; ')}.` : '',
    a ? `- Light: from the ${a.lighting.direction}, ${a.lighting.warmth}${a.lighting.notes ? ` (${a.lighting.notes})` : ''}; the same time of day all the way round, with consistent shadows.` : '',
    a?.palette.length ? `- Colour palette: ${a.palette.slice(0, 5).join(', ')}.` : '',
    '- The same furniture styles, colours, decor, materials and mood, and every tile exactly as laid.',
  ].filter(Boolean).join('\n')

  const reconstruct = [
    'RECONSTRUCT THE UNSEEN SIDES as natural continuations of this room (nothing that contradicts reference image 2):',
    sideLine('Left wall', a?.unseen.left ?? '', 'continue the walls and floor in the same finish, with furniture that suits the room against the wall'),
    sideLine('Right wall', a?.unseen.right ?? '', 'continue the walls and floor in the same finish, with furniture that suits the room against the wall'),
    sideLine('Behind the camera', a?.unseen.behind ?? '', 'a quiet wall with a door or opening, plain where it meets the image edges'),
    sideLine('Ceiling', a?.unseen.ceiling ?? a?.surfaces.ceiling ?? '', 'a plain ceiling with the same lighting fittings as the photograph'),
    '- Corners and transitions: skirting, corners and door frames meet cleanly; the floor tiles run on unbroken to every wall.',
    "- Scale: the camera is a person's eye standing in a clear area of bare tiled floor at least 2 metres all round;",
    '  large pieces stand against walls or at least 3 metres away, never beside or beneath the camera.',
  ].join('\n')

  const guide = CATEGORY_GUIDE.find(([re]) => re.test(opts.category) || re.test(a?.roomType ?? ''))
  const category = `THIS ROOM: ${opts.category}${a?.roomType && a.roomType.toLowerCase() !== opts.category.toLowerCase() ? ` (it reads as: ${a.roomType})` : ''}. ` +
    (guide?.[1] ?? 'Continue it with the furniture and fittings a room of this kind has, at real sizes against the walls.')

  const tiles = [
    `THE TILES — ${opts.placed.length}, each with its own reference image:`,
    ...opts.placed.map(({ surface, product, size }, i) =>
      `${i + 1}. "${product.name}" — reference image ${i + offset + 1}, a patch laid at true scale (and, when photographed, a full-resolution close-up of its surface on the right): ${surface.toLowerCase()}, ` +
      `${(size ?? product.size).replace(/x/i, ' × ')} mm, ${product.finish} finish. Reproduce its colour, pattern, texture and sheen exactly.` +
      (laid.has(product.id)
        ? ' Its photograph shows it already laid: the tile shape, laying pattern, motif and joints in it ARE the tile — keep them exactly, never re-lay it as plain squares.'
        : opts.motif?.has(product.id)
          ? ` One tile's face is PRINTED with exactly ${opts.motif.get(product.id)!.nx} × ${opts.motif.get(product.id)!.ny} shapes and lines on every tile — that count, no more and no fewer: they are the print, not joints and not separate tiles — joints fall only at the tile's own edges, as in reference image 1. Draw those joints as clearly visible, straight grout lines in the grout colour reference image 1 shows. Never draw one printed shape as a whole tile.`
          : '')),
    ...(() => {
      const r = opts.room
      const floor = opts.placed.find((p) => p.surface === 'Floor')
      if (!r || !floor) return []
      const c = floorCount({ ...r, stated: r.known, label: '' }, floor.size ?? floor.product.size)
      return c ? [`The room is ${r.widthM} m wide and ${r.depthM} m deep${r.known ? ', the same room as the approved photograph' : ''}: its floor holds exactly ${c.label} of the floor tile, wall to wall, as drawn in reference image 1. Keep that number — do not draw fewer, larger tiles or more, smaller ones.`] : []
    })(),
    'Tile preservation matters most: the tiles in reference image 1 are the tiles of the finished panorama, at that scale.',
    'Do not smooth, simplify or re-invent a tile surface: every spot, vein, grain line and joint in reference image 1 stays where it is, in its own colour — only light, shadow and reflection are added on top.',
    'Under the brightest reflection, highlight or patch of sunlight the tile\'s own pattern, colours and joints stay visible at the same scale; never turn part of a surface into plain or differently patterned tiles because light falls on it.',
    'Joints between tiles run straight and square to the room — plumb and level on walls, parallel to the walls on the floor — following only the panorama projection, never diagonal or fanning out; a diagonal line printed on a tile stays inside that tile and is never a joint.',
  ].join('\n')

  const avoid = [
    'AVOID (negative prompt): stretched or smeared areas; the photograph repeated, mirrored or tiled around the sphere;',
    'duplicated furniture or doubled windows; a seam or colour step where the left and right edges meet; black or empty',
    'regions; swirling or pinched ceiling and floor at the poles; bent verticals or fisheye distortion; a different tile',
    'design, colour or size; tiles shrunk or enlarged; wandering joint lines; furniture close to the camera; a rug',
    'hiding most of the floor; text, logos, watermarks, people, pets, a visible camera or tripod.',
  ].join(' ')

  const parts = {
    references,
    projection: PROJECTION,
    preserve,
    reconstruct,
    category,
    tiles,
    avoid,
  }
  const prompt = [
    references, '', PROJECTION, '', preserve, '', reconstruct, '', category, '', tiles, '', avoid,
    opts.description ? `\nTHE BRIEF THE ROOM WAS MADE FROM: ${opts.description}` : '',
  ].join('\n')
  return { version: PROMPT_VERSION, prompt, parts }
}
