import sharp from 'sharp'
import { storage } from '../storage/index.js'
import { tileFaceSvg } from '../render/tileFace.js'
import type { ApiProduct } from '../repo/catalogue.js'
import type { GenerateRequest, ReferenceImage } from './imageGen.js'

/*
  TURNING A BOARD INTO A REQUEST — which tile goes where, and what to say.

  ── WHERE EACH TILE GOES ───────────────────────────────────────────────────

  By order on the board: the first tile is the floor, the second the walls,
  the third a feature wall, the rest accents. "Swap tiles" in the app rotates
  that order and asks again, which is how a salesperson tries "what if the
  grey went on the floor instead". The placement travels back with the picture
  so the screen can say which tile it put where.

  ── WHAT THE MODEL IS GIVEN ────────────────────────────────────────────────

  Each tile's own photograph (or, for a tile never photographed, the face the
  app draws for it) as a reference image, named in the prompt by position, with
  its real size and finish. For Try IVA Custom the client's room photograph
  goes FIRST and the prompt says to keep its architecture and camera.
*/

export const SURFACES = ['Floor', 'Walls', 'Feature wall', 'Accents'] as const

export interface Placement { surface: string; productId: string }

export function placementsFor(productIds: string[]): Placement[] {
  return productIds.map((productId, i) => ({ surface: SURFACES[Math.min(i, SURFACES.length - 1)] ?? 'Accents', productId }))
}

const SURFACE_WORDS: Record<string, string> = {
  Floor: 'the floor',
  Walls: 'the main walls',
  'Feature wall': 'one feature wall (behind the focal point — a TV unit, bed, vanity or counter)',
  Accents: 'small accent areas only (a backsplash, a niche, a counter front or a step)',
}

const mm = (size: string) => size.replace(/x/i, ' × ') + ' mm'

export function buildPrompt(opts: {
  description: string
  placed: { surface: string; product: ApiProduct }[]
  hasRoom: boolean
}): string {
  const offset = opts.hasRoom ? 2 : 1
  const lines = opts.placed.map(({ surface, product }, i) =>
    `- Image ${i + offset} is the tile "${product.name}" (${product.type}, ${product.finish} finish, ` +
    `${mm(product.size)}): use it on ${SURFACE_WORDS[surface] ?? surface.toLowerCase()}.`)

  const scene = opts.hasRoom
    ? [
        'Image 1 is a photograph of the client\'s own room. Keep its architecture, windows, doors, ceiling,',
        'camera position, perspective and daylight exactly as they are. If the room is unfinished or under',
        'construction, finish it into a completed, furnished interior that suits the description — but never',
        'move a wall or change the camera.',
      ]
    : [
        'Create a new, photorealistic interior photograph that suits the description.',
      ]

  return [
    'You are visualising tiles for a tile showroom. The picture must look like a real interior photograph',
    'taken with a professional camera at eye level — not a render with a plastic look.',
    '',
    `The client's brief: ${opts.description.trim() || 'a calm, contemporary room'}`,
    '',
    ...scene,
    '',
    'Tiles to use — copy each one EXACTLY from its reference image (colour, veining, pattern, texture and',
    'sheen); do not invent other tile designs and do not recolour them:',
    ...lines,
    '',
    'Lay every tile at its real size with fine, even grout lines, in straight courses aligned to the room.',
    'Keep the tiles clearly visible and well lit. No text, no logos, no watermarks, no people.',
  ].join('\n')
}

/* ------------------------------------------------------------- references */

/* A tile's own photograph when it has one, else the face the app draws. */
export async function tileReference(product: ApiProduct): Promise<ReferenceImage> {
  let source: Buffer | null = null
  if (product.imageKey) source = await storage.get(`${product.imageKey}/card.webp`)
  if (!source) source = Buffer.from(tileFaceSvg(product, 640))
  const data = await sharp(source).resize(768, 768, { fit: 'inside', withoutEnlargement: false }).png().toBuffer()
  return { data, mime: 'image/png', label: `tile ${product.name}` }
}

/*
  The client's room photograph, and the shape the result should take — a
  mockup of an upright photo should itself be upright.
*/
export async function roomReference(storageKey: string): Promise<{ ref: ReferenceImage; aspect: GenerateRequest['aspect'] }> {
  const source = await storage.get(`${storageKey}/full.webp`)
  if (!source) throw new Error('The room photo could not be found. Upload it again.')
  const image = sharp(source)
  const meta = await image.metadata()
  const ratio = (meta.width ?? 4) / (meta.height ?? 3)
  const aspect: GenerateRequest['aspect'] =
    ratio >= 1.6 ? '16:9' : ratio >= 1.4 ? '3:2' : ratio >= 1.15 ? '4:3' : ratio >= 0.87 ? '1:1' : ratio >= 0.72 ? '3:4' : '2:3'
  const data = await image.resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
  return { ref: { data, mime: 'image/jpeg', label: 'room photo' }, aspect }
}
