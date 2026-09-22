import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { route, param, parseBody, notFound, ApiError } from '../http.js'
import { requireAdmin } from '../auth/middleware.js'
import { processImage, variantKey, variantsFor, type AssetKind } from '../assets/images.js'
import { processDocument, type DocumentKind } from '../assets/documents.js'
import * as assetsRepo from '../repo/assets.js'
import { storage } from '../storage/index.js'
import * as cache from '../repo/cache.js'
import * as adminRepo from '../repo/admin.js'
import { record, requireReason, type EntityType } from '../activity.js'

/*
  Uploading and serving real photography.

  Until an asset is attached, every image in HYBRID is generated procedurally.
  That was always scaffolding against the spec's own flagged schedule risk
  (§29 — a finished app with only a handful of usable materials in it). This is
  the seam where real assets replace it, and nothing else in the app changes:
  the frontend falls back to the procedural face whenever a key is null.
*/

export const assetsRouter = Router()

const KINDS: AssetKind[] = ['product', 'texture', 'pano', 'application', 'room']

/*
  Files are buffered in memory, not written to a temp directory. Uploads are
  admin-only, occasional and processed immediately, so a spool file would only
  add cleanup to get wrong. A 360° panorama is the largest realistic input.
*/
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
})

/*
  A multer rejection arrives as an error with a code, not as a validation
  failure, so it would otherwise surface as a 500 "something went wrong" — which
  tells whoever is uploading nothing about the 60MB limit they just hit.
*/
function uploadOne(field: string) {
  const handler = upload.single(field)
  return (req: Parameters<typeof handler>[0], res: Parameters<typeof handler>[1], next: Parameters<typeof handler>[2]) => {
    handler(req, res, (err: unknown) => {
      if (err && typeof err === 'object' && 'code' in err) {
        const code = (err as { code: string }).code
        if (code === 'LIMIT_FILE_SIZE') {
          next(new ApiError(413, 'That file is larger than 60MB. Export it smaller and try again.'))
          return
        }
        next(new ApiError(400, `Upload rejected (${code}).`))
        return
      }
      next(err)
    })
  }
}

/* ------------------------------------------------------------------ upload */

assetsRouter.post('/:kind', requireAdmin, uploadOne('file'), route(async (req, res) => {
  const kind = param(req, 'kind') as AssetKind
  if (!KINDS.includes(kind)) {
    throw new ApiError(400, `Unknown asset kind "${kind}". Expected one of: ${KINDS.join(', ')}.`)
  }
  if (!req.file) throw new ApiError(400, 'No file was uploaded. Send it as "file".')

  let processed
  try {
    processed = await processImage(req.file.buffer, kind, req.file.originalname)
  } catch (err) {
    /* Bad images are the caller's problem, not a server fault. */
    throw new ApiError(400, (err as Error).message)
  }

  const record = await assetsRepo.recordAsset(processed, kind, req.file.originalname)
  res.status(201).json({
    id: record.id,
    kind,
    storageKey: record.storageKey,
    width: record.width,
    height: record.height,
    bytes: record.bytes,
    variants: processed.variants,
  })
}))

assetsRouter.get('/', requireAdmin, route(async (req, res) => {
  const kind = KINDS.includes(req.query.kind as AssetKind) ? (req.query.kind as AssetKind) : undefined
  res.json(await assetsRepo.listAssets(kind))
}))

/** How much real photography is still missing (spec §29). */
assetsRouter.get('/coverage', requireAdmin, route(async (_req, res) => {
  res.json(await assetsRepo.assetCoverage())
}))

assetsRouter.delete('/:id', requireAdmin, route(async (req, res) => {
  const reason = requireReason(req, 'deleting this file')
  const asset = await assetsRepo.getAsset(param(req, 'id'))
  const outcome = await assetsRepo.deleteAsset(param(req, 'id'))
  if (outcome === 'missing') throw notFound('Asset not found')
  if (outcome === 'in-use') {
    throw new ApiError(409, 'This asset is still attached to a product or a room. Detach it first.')
  }
  await record(req, {
    action: 'deleted', entityType: 'file', entityId: param(req, 'id'),
    entityName: asset?.originalName || asset?.storageKey || '', reason,
  })
  res.json({ deleted: true })
}))

/* ------------------------------------------------------------------ attach */

const attachSchema = z.object({
  /* null detaches, restoring the procedural fallback. */
  storageKey: z.string().max(200).nullable(),
})

/*
  WHAT EACH SLOT IS, for the history: which record holds it, in which column,
  and what to call it. Putting a file into an EMPTY slot is an addition and
  needs no reason; replacing or removing one that was there is a change, and
  does — the same rule as every other edit.
*/
interface Slot {
  kind: 'product' | 'room' | 'catalogue' | 'video'
  column: string
  entityType: EntityType
  label: string
}

const attach = (
  path: string,
  slot: Slot,
  apply: (req: Parameters<typeof route>[0] extends never ? never : any, key: string | null) => Promise<boolean>,
) => assetsRouter.put(path, requireAdmin, route(async (req, res) => {
  const { storageKey } = parseBody(attachSchema, req.body)
  const before = await adminRepo.rowById(slot.kind, param(req, 'id'))
  if (!before) throw notFound('Nothing found to attach that to')

  /* A seeded video's bare filename was never uploaded — replacing it is adding. */
  const previous = String(before[slot.column] ?? '')
  const had = previous.includes('/')
  const action = !storageKey ? 'removed' : had ? 'replaced' : 'added'
  if (action === 'removed' && !had) { res.json({ storageKey }); return }
  const reason = action === 'added' ? null
    : requireReason(req, action === 'removed' ? `removing this ${slot.label}` : `replacing this ${slot.label}`)

  const ok = await apply(req, storageKey)
  if (!ok) throw notFound('Nothing found to attach that to')
  await cache.refresh()

  const name = slot.kind === 'product' ? `${before.name} (${before.code})` : String(before.name ?? before.title ?? '')
  await record(req, {
    action: `${slot.label.toLowerCase().replace(/ /g, '-')}-${action}`, entityType: slot.entityType,
    entityId: param(req, 'id'), entityName: name, reason,
  })
  res.json({ storageKey })
}))

attach('/attach/products/:id/image', { kind: 'product', column: 'imageKey', entityType: 'tile', label: 'photo' }, (req, key) =>
  assetsRepo.attachProductImage(param(req, 'id'), key))
attach('/attach/products/:id/texture', { kind: 'product', column: 'textureKey', entityType: 'tile', label: 'texture' }, (req, key) =>
  assetsRepo.attachProductTexture(param(req, 'id'), key))
attach('/attach/products/:id/application', { kind: 'product', column: 'applicationKey', entityType: 'tile', label: 'room shot' }, (req, key) =>
  assetsRepo.attachProductApplication(param(req, 'id'), key))
/*
  Each mockup slot takes ONE kind of file and says so.

  The mockup picture and the 360° panorama are different files shown in
  different ways; letting either slot accept the other is how a panorama ends
  up stretched flat across TTMockup, or a flat picture wrapped round the viewer.
*/
attach('/attach/rooms/:id/render', { kind: 'room', column: 'renderKey', entityType: 'mockup', label: 'picture' }, async (req, key) => {
  if (key) {
    const problem = await assetsRepo.kindProblem(key, 'room',
      'That file was not uploaded as a mockup picture. This slot takes a normal picture — 360° panoramas have their own page.')
    if (problem) throw new ApiError(400, problem)
  }
  return assetsRepo.attachRoomRender(param(req, 'id'), key)
})
attach('/attach/rooms/:id/pano', { kind: 'room', column: 'panoKey', entityType: 'panorama', label: '360 view' }, async (req, key) => {
  if (key) {
    const problem = await assetsRepo.kindProblem(key, 'pano',
      'That file is not a 360° panorama. Upload an equirectangular 2:1 image here.')
    if (problem) throw new ApiError(400, problem)
  }
  return assetsRepo.attachRoomPano(param(req, 'id'), key)
})
/* ------------------------------------------------------------------ serve */

/*
  Serving is PUBLIC and separate from the admin router.

  Product photography ends up on the client's own phone through a share page, so
  requiring a session here would break the closing ritual exactly as it would for
  the share page itself (spec §11).

  Immutable cache headers are safe because keys contain random bytes: a changed
  image is always a new key, so a cached copy can never be the wrong one.
*/
export const assetFileRouter = Router()

assetFileRouter.get('/:kind/:year/:id/:variant', route(async (req, res) => {
  const kind = param(req, 'kind') as AssetKind
  if (!KINDS.includes(kind)) throw notFound('Asset not found')

  const storageKey = `${kind}/${param(req, 'year')}/${param(req, 'id')}`
  const variant = param(req, 'variant').replace(/\.(webp|png)$/, '')
  if (!variantsFor(kind).includes(variant)) {
    throw new ApiError(400, `Unknown variant "${variant}". Available: ${variantsFor(kind).join(', ')}.`)
  }

  const key = variantKey(storageKey, kind, variant)

  /*
    `?proxy=1` — serve the bytes from THIS origin instead of redirecting.

    WebGL is the reason. A texture drawn into a canvas must be CORS-clean, and a
    bucket that sends no Access-Control-Allow-Origin fails the load outright —
    which in the 360° viewer is a black room rather than a broken image, with the cause
    only visible in the console. A plain <img> has no such requirement, so
    product photos worked and only the 360° viewer broke.

    Configuring CORS on the bucket is the better answer and keeps egress free;
    this exists so the app works while that is missing, and so a private bucket
    stays usable at all.
  */
  const wantsProxy = req.query.proxy === '1'

  /* When the driver can serve bytes directly (a bucket behind a CDN), get out
     of the way rather than proxying them through this process. */
  const direct = wantsProxy ? null : storage.publicUrl(key)
  if (direct) {
    res.redirect(302, direct)
    return
  }

  const body = await storage.get(key)
  if (!body) throw notFound('Asset not found')

  res.set('Content-Type', 'image/webp')
  res.set('Cache-Control', 'public, max-age=31536000, immutable')
  /* Proxied bytes are read into a WebGL texture, so they must be CORS-clean.
     These are public assets already — the same ones a client's phone loads
     from a share page — so there is nothing here to withhold. */
  res.set('Access-Control-Allow-Origin', '*')
  res.send(body)
}))

/* ================================================================
   Documents — catalogue PDFs and product videos
   ================================================================

   A separate route from /:kind because these are not images: nothing is
   resized, no derivatives exist, and the multer limit has to be far larger —
   a product video is comfortably bigger than the 60MB an image upload allows.
*/

const docUpload = multer({
  storage: multer.memoryStorage(),
  /* Large, but bounded. A showroom video that will not fit in 500MB needs
     transcoding before it belongs in an iPad app anyway. */
  limits: { fileSize: 500 * 1024 * 1024, files: 1 },
})

function uploadDoc(field: string) {
  const handler = docUpload.single(field)
  return (req: Parameters<typeof handler>[0], res: Parameters<typeof handler>[1], next: Parameters<typeof handler>[2]) => {
    handler(req, res, (err: unknown) => {
      if (err && typeof err === 'object' && 'code' in err) {
        const code = (err as { code: string }).code
        if (code === 'LIMIT_FILE_SIZE') {
          next(new ApiError(413, 'That file is larger than 500MB. Compress it and try again.'))
          return
        }
        next(new ApiError(400, `Upload rejected (${code}).`))
        return
      }
      next(err)
    })
  }
}

const DOC_KINDS: DocumentKind[] = ['catalogue', 'video']

assetsRouter.post('/doc/:kind', requireAdmin, uploadDoc('file'), route(async (req, res) => {
  const kind = param(req, 'kind') as DocumentKind
  if (!DOC_KINDS.includes(kind)) {
    throw new ApiError(400, `Unknown document kind "${kind}". Expected one of: ${DOC_KINDS.join(', ')}.`)
  }
  if (!req.file) throw new ApiError(400, 'No file was uploaded. Send it as "file".')

  let processed
  try {
    processed = await processDocument(req.file.buffer, kind, req.file.originalname)
  } catch (err) {
    throw new ApiError(400, (err as Error).message)
  }

  const record = await assetsRepo.recordAsset(processed, kind as never, req.file.originalname)
  res.status(201).json({
    id: record.id,
    kind,
    storageKey: record.storageKey,
    bytes: record.bytes,
    mime: processed.mime,
  })
}))

attach('/attach/catalogues/:id/file', { kind: 'catalogue', column: 'fileKey', entityType: 'brochure', label: 'PDF' }, (req, key) =>
  assetsRepo.attachCatalogueFile(param(req, 'id'), key))
attach('/attach/videos/:id/file', { kind: 'video', column: 'fileKey', entityType: 'video', label: 'film' }, (req, key) =>
  assetsRepo.attachVideoFile(param(req, 'id'), key))

/*
  Everything that can take an asset, and whether it has one.

  One call rather than four, because the admin screen needs the whole picture
  to render a checklist and would otherwise reassemble it from separate
  requests that can disagree with each other mid-flight.
*/
assetsRouter.get('/targets', requireAdmin, route(async (_req, res) => {
  res.json(await assetsRepo.assetTargets())
}))
