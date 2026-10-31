import { ApiError } from '../http.js'
import { processImage } from '../assets/images.js'
import * as assetsRepo from '../repo/assets.js'
import type { ApiProduct } from '../repo/catalogue.js'
import { generateImage, ImageAiError, type ReferenceImage, type GenerateRequest } from './imageGen.js'
import { buildPrompt, placementsFor, roomReference, stageReference, tileReference } from './mockups.js'
import { enhanceImage } from './enhance.js'

/*
  ONE MOCKUP PICTURE, MADE — the work behind POST /api/renders/generate,
  shared with the 360° evaluation suite (scripts/eval-360.ts) so a test room
  is made exactly the way a salesperson's is, never by a look-alike copy.
  The route keeps everything about WHO may ask and the draft it records;
  this is only the picture: references, brief, the model, enhancement and
  the stored asset.
*/
export async function makeMockupPicture(input: {
  productIds: string[]
  products: ApiProduct[]
  description?: string
  roomImageKey?: string | null
  sizes?: Record<string, string>
}) {
  const products = input.products
  /* Only sizes for tiles actually on the board count, and only ones that read
     as a tile size — anything else falls back to the catalogue's own. */
  const chosen: Record<string, string> = {}
  for (const id of input.productIds) {
    const v = input.sizes?.[id]
    if (v !== undefined) chosen[id] = v
  }
  const placements = placementsFor(input.productIds, chosen)
  const images: ReferenceImage[] = []
  /* 3:2, the proportion the reference visualisations are made in and the one
     a share lays out best; a room photo overrides it with its own shape. */
  let aspect: GenerateRequest['aspect'] = '3:2'
  const placed = placements.map((pl, i) => ({ surface: pl.surface, product: products[i]!, size: pl.size }))
  /*
    REFERENCE IMAGE 1 IS THE ROOM: the client's own photograph, or — for a
    room the AI invents — the tile layout drawn to exact scale from the
    board's tiles (ai/tileStage.ts), so the grid size and every spot on the
    tiles are fixed before the model starts. The first image is the one these
    models keep most faithfully.
  */
  if (input.roomImageKey) {
    const room = await roomReference(input.roomImageKey)
    images.push(room.ref)
    aspect = room.aspect
  } else {
    images.push(await stageReference(placed))
  }
  /*
    Then each tile's swatch in BOARD ORDER, laid at the size chosen for this
    room — so the floor tile comes straight after the room.
  */
  const drawnTiles: string[] = []
  const laidTiles: string[] = []
  for (const [i, p] of products.entries()) {
    const ref = await tileReference(p!, placements[i]!.size)
    if (ref.drawn) drawnTiles.push(p!.id)
    if (ref.laid) laidTiles.push(p!.id)
    images.push(ref)
  }

  const prompt = buildPrompt({
    description: input.description ?? '',
    placed,
    hasRoom: Boolean(input.roomImageKey),
    stage: !input.roomImageKey,
    drawnTiles,
    laidTiles,
  })

  let generated
  try {
    generated = await generateImage({ prompt, images, aspect })
  } catch (err) {
    if (err instanceof ImageAiError) throw new ApiError(err.status, err.message)
    throw err
  }

  /*
    ENHANCED, then CHECKED BEFORE IT IS KEPT. Every generated picture goes
    through Real-ESRGAN (ai/enhance.ts) — 4x on the GPU, back down to 2x —
    so a mockup shown full screen on an iPad keeps its grout lines and
    veining crisp. If the enhancer is missing or fails, the model's own
    picture is kept and the log says why. What comes back must still be a
    real picture of a usable size; a truncated or empty reply is the
    provider's failure, said as one, never stored as a mockup.
  */
  const enhanced = generated.provider === 'mock'
    ? { data: generated.data, enhanced: false, method: null, note: 'sample picture' }
    : await enhanceImage(generated.data, { maxLongSide: 3840 })
  if (!enhanced.enhanced && generated.provider !== 'mock') console.warn(`  enhance  : mockup kept unenhanced — ${enhanced.note}`)
  else if (enhanced.method) console.log(`  enhance  : mockup ${enhanced.method === 'realesrgan' ? 'upscaled with Real-ESRGAN' : 'sharpened'}`)
  let processed
  try {
    processed = await processImage(enhanced.data, 'room', 'ai-mockup', { minLongSide: 512 })
  } catch (err) {
    console.warn(`  image ai : unusable picture from ${generated.provider}/${generated.model} — ${(err as Error).message}`)
    throw new ApiError(502, 'The AI sent back a picture that could not be used. Try again.')
  }
  const asset = await assetsRepo.recordAsset(processed, 'room', 'ai-mockup')
  return { asset, generated, enhanced, placements }
}
