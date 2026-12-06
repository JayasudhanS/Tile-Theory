import sharp from 'sharp'
import { randomBytes } from 'node:crypto'
import { storage } from '../storage/index.js'

/*
  Turning an upload into the images Tile Theory actually serves.

  Three things happen here that are not optional:

  1. THE FILE IS IDENTIFIED BY ITS CONTENT, not its name or its Content-Type.
     Both are supplied by whoever is uploading. sharp reads the actual header, so
     a .jpg that is really something else is rejected rather than stored.

  2. METADATA IS STRIPPED. Photographs of a client's own room can carry GPS
     coordinates in EXIF, and those would otherwise travel into a PDF the client
     shares onward. sharp drops all metadata unless explicitly told to keep it.

  3. DERIVATIVES ARE GENERATED. The iPad shows a wall of tiles; sending the
     print-resolution original for every card would stall a showroom on hotel
     Wi-Fi. Each kind gets sizes that match how it is used.
*/

export type AssetKind = 'product' | 'texture' | 'pano' | 'application' | 'room'

/* Sizes per kind, longest edge in pixels. */
const RECIPES: Record<AssetKind, { name: string; width: number; quality: number }[]> = {
  product: [
    { name: 'full', width: 1600, quality: 82 },
    { name: 'card', width: 640, quality: 78 },
    { name: 'thumb', width: 220, quality: 70 },
  ],
  texture: [
    /* The surface the AI copies grain and veining from: kept large, because a
       close-up of it goes to the model at its own resolution. */
    { name: 'full', width: 2048, quality: 88 },
    { name: 'card', width: 480, quality: 78 },
  ],
  /*
    A TTMOCKUP PICTURE — the mockup itself. Shown full screen on an iPad, as a
    card in the gallery deck, and as a small preview in the admin.
  */
  room: [
    /* 4K: a mockup is enhanced to 3840 px (ai/enhance.ts) and shown full screen on a 4K TV as well as an iPad. */
    { name: 'full', width: 3840, quality: 86 },
    { name: 'card', width: 960, quality: 76 },
    { name: 'preview', width: 480, quality: 70 },
  ],
  /* A 360° panorama — the OPTIONAL extra — is looked around inside and
     zoomed, so it keeps real size. */
  pano: [
    { name: 'full', width: 4096, quality: 80 },
    { name: 'preview', width: 1024, quality: 70 },
    /* The sharp one, swapped in where you stand on a device that can hold it:
       a showroom room enhanced 2x is 7648 across. A smaller panorama simply
       gets an hd the same size as its full. */
    { name: 'hd', width: 7680, quality: 86 },
  ],
  /* An interior shot. Wide, because it is shown as a landscape plate, and it
     gets a card size so the catalogue grid never pulls the full one. */
  application: [
    { name: 'full', width: 2200, quality: 82 },
    { name: 'card', width: 900, quality: 76 },
  ],
}

const MAX_PIXELS = 80_000_000   // guards against decompression-bomb uploads
const ACCEPTED = new Set(['jpeg', 'png', 'webp', 'avif', 'tiff'])

export interface ProcessedAsset {
  /** Base key; variants are `${storageKey}/${name}.webp`. */
  storageKey: string
  /** Milliseconds spent encoding the variants and uploading them to storage — kept apart, so a slow save can be traced to one or the other. */
  ms?: { encode: number; upload: number }
  mime: string
  bytes: number
  width: number
  height: number
  variants: string[]
}

export async function processImage(
  buffer: Buffer,
  kind: AssetKind,
  originalName?: string,
  /*
    The size rule for a mockup picture, overridable by the SERVER only: an
    AI-generated mockup comes back at the model's own size (often 1024–1536px),
    and a client's room photo for Try IVA Custom only has to be good enough to
    work from. Admin uploads keep the 1600px rule.
  */
  opts: { minLongSide?: number } = {},
): Promise<ProcessedAsset> {
  let image = sharp(buffer, { limitInputPixels: MAX_PIXELS })
  const meta = await image.metadata().catch(() => {
    throw new Error('That file is not an image Tile Theory can read.')
  })

  if (!meta.format || !ACCEPTED.has(meta.format)) {
    throw new Error(`Unsupported image format${meta.format ? ` (${meta.format})` : ''}. Use JPEG, PNG, WebP or TIFF.`)
  }
  if (!meta.width || !meta.height) {
    throw new Error('That image has no readable dimensions.')
  }

  /*
    THE SIZE A PERSON SEES, not the size the file stores.

    A phone saves most photos sideways and records the quarter turn in EXIF
    (orientations 5–8). The raw numbers of a landscape room shot can therefore
    say portrait, and the other way round — so every rule below judged a phone
    photo by the wrong shape. rotate() further down bakes the turn into the
    stored pixels, so the upright size is also the one to record.
  */
  const turned = (meta.orientation ?? 1) >= 5
  const width = turned ? meta.height : meta.width
  const height = turned ? meta.width : meta.height

  /*
    A panorama is checked for SHAPE, not just readability.

    An equirectangular image is a sphere unwrapped: 360° across by 180° down,
    which is exactly 2:1. Anything else mapped onto the sphere still renders —
    it just renders WRONG, wrapping a normal photograph round the viewer with
    the room bending as they turn, and nothing downstream can detect that. The
    2% tolerance allows for a stitcher that rounds an odd pixel; a 16:9 photo is
    1.78 and is caught.

    Resolution is checked too: below 4096 across, the wall a client is looking
    at is a few hundred pixels wide and the tile on it turns to mush.
  */
  if (kind === 'pano') {
    const ratio = width / height
    if (Math.abs(ratio - 2) > 0.04) {
      throw new Error(
        `A 360° panorama must be equirectangular — exactly 2:1. This one is ` +
        `${width}×${height} (${ratio.toFixed(2)}:1). Export it as ` +
        `equirectangular / "photo sphere", not as a normal photo.`,
      )
    }
    if (width < (opts.minLongSide ?? 4096)) {
      throw new Error(
        `A 360° panorama needs to be at least ${opts.minLongSide ?? 4096}×${(opts.minLongSide ?? 4096) / 2}. This one is ` +
        `${width}×${height}, which goes soft as soon as a client zooms in.`,
      )
    }
  }

  /*
    A MOCKUP PICTURE is a normal picture — no 2:1 rule, which is exactly what
    once made this upload impossible: it went through `pano`, and every
    ordinary interior shot was rejected as "not equirectangular".

    One check: big enough to fill an iPad. Portrait is allowed — a bathroom
    wall is often shot upright — and TTMockup shows it whole over a blurred
    fill rather than cropping it. (Landscape used to be required, back when a
    tile was laid into the photograph and a crop lost the floor.)
  */
  const minLongSide = opts.minLongSide ?? 1600
  if (kind === 'room' && Math.max(width, height) < minLongSide) {
    throw new Error(
      `A mockup picture needs to be at least ${minLongSide}px on its longer side. This ` +
      `one is ${width}×${height}, which goes soft on an iPad.`,
    )
  }

  /* Honour the camera's rotation flag, then discard it along with the rest of
     the metadata, so orientation is baked into the pixels. */
  image = image.rotate()

  const base = `${kind}/${new Date().toISOString().slice(0, 7)}/${randomBytes(8).toString('hex')}`
  const variants: string[] = []
  let totalBytes = 0
  const ms = { encode: 0, upload: 0 }

  for (const recipe of RECIPES[kind]) {
    const te = Date.now()
    const out = await image
      .clone()
      /* `withoutEnlargement` keeps a small original from being upscaled into
         a blurry "full" that pretends to be higher resolution than it is. */
      .resize({ width: recipe.width, withoutEnlargement: true })
      .webp({ quality: recipe.quality })
      .toBuffer()
    ms.encode += Date.now() - te
    const tu = Date.now()
    await storage.put(`${base}/${recipe.name}.webp`, out, 'image/webp', { originalName })
    ms.upload += Date.now() - tu
    variants.push(recipe.name)
    totalBytes += out.length
  }

  return {
    storageKey: base,
    ms,
    mime: 'image/webp',
    bytes: totalBytes,
    width,
    height,
    variants,
  }
}

/** Resolves a variant to its object key, falling back to the largest available. */
export function variantKey(storageKey: string, kind: AssetKind, variant?: string): string {
  const names = RECIPES[kind].map((r) => r.name)
  const chosen = variant && names.includes(variant) ? variant : names[0]
  return `${storageKey}/${chosen}.webp`
}

export const variantsFor = (kind: AssetKind) => RECIPES[kind].map((r) => r.name)
