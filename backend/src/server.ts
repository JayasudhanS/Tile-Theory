import express, { type RequestHandler } from 'express'
import { mailer } from './auth/mailer.js'
import cors from 'cors'
import QRCode from 'qrcode'
import { existsSync, statSync, createReadStream } from 'node:fs'
import { join, extname } from 'node:path'

import { PORT, PUBLIC_URL, ASSETS_DIR, META_TOUR_URL, IS_PROD, CORS_ALLOW, TRUST_PROXY } from './config.js'
import { route, param, parseBody, errorHandler, requestLog, notFound, ApiError } from './http.js'
import * as cache from './repo/cache.js'
import { createBundle, getBundle, recordOpen, listBundles, revokeBundle } from './repo/shares.js'
import { studioRouter } from './routes/studio.js'
import { rendersRouter } from './routes/renders.js'
import { showroomRouter } from './routes/showroom.js'
import { clearPendingRequests, numberMoodboards } from './db/upkeep.js'
import { recoverInterrupted } from './showroom/studioRooms.js'
import { generationCounts } from './repo/generations.js'
import { adminRouter } from './routes/admin.js'
import { assetsRouter, assetFileRouter } from './routes/assets.js'
import { authRouter } from './routes/auth.js'
import { shareInputSchema } from './share/sections.js'
import { attachUser, requireAuth } from './auth/middleware.js'
import { countUsers } from './auth/users.js'
import { rateLimit } from './auth/rateLimit.js'
import { purgeExpiredSessions } from './auth/sessions.js'

import { withCache as pdfCache, pruneStale } from './pdf/cache.js'

import { renderSharePdf } from './pdf/generate.js'
import { renderLandingPage } from './pages/landing.js'
import { attachRenders, renderSectionProblem } from './share/renders.js'
import { foldBoards, isBoard, boardImageFor } from './share/boards.js'
import { documentKey } from './assets/documents.js'
import { storage, verifyStorage } from './storage/index.js'
import { securityHeaders, noStore, corsOptions } from './security.js'
import { checkProductionConfig } from './prodCheck.js'
import { assertSchemaReady } from './db/ready.js'
import { face } from './render/fonts.js'
import { cleanSize, tileSample } from './ai/mockups.js'

/*
  A production server refuses to start on a configuration that would quietly
  misbehave — above all a missing PUBLIC_URL, which would print a QR code no
  client's phone can open (prodCheck.ts). Development is not held to this.
*/
if (IS_PROD) {
  const report = checkProductionConfig(process.env)
  for (const w of report.warnings) console.warn(`  config   : ${w}`)
  if (report.fatal.length > 0) {
    console.error('Tile Theory cannot start in production with this configuration:')
    for (const f of report.fatal) console.error(`  ✗ ${f}`)
    process.exit(1)
  }
}

const app = express()
app.disable('x-powered-by')
/* Behind a reverse proxy, req.ip is the real visitor only if the proxy is trusted. */
if (TRUST_PROXY !== false) app.set('trust proxy', TRUST_PROXY)
app.use(securityHeaders({ hsts: IS_PROD && PUBLIC_URL.startsWith('https:') }))
app.use(cors(corsOptions(CORS_ALLOW)))
app.use(express.json({ limit: '2mb' }))
app.use(requestLog)

/* Resolves a bearer token into req.user when one is present. Never rejects —
   individual routes decide what they require. */
app.use(attachUser)

/*
  NOBODY USES THE APP WITHOUT A LOGIN. The catalogue and product reads need a
  signed-in Admin or Sales person, like everything else under /api.

  What stays public is deliberate and short: sign-in itself, the client's share
  page and its PDF (a client scans a QR on their own phone and never meets a
  login), and the files those pages and the app load by plain URL — pictures
  (/assets), brochure PDFs and videos — which an <img> or <video> cannot send
  a token for. Those carry no catalogue data of their own.
*/
const readGuard = [requireAuth]

/* ------------------------------------------------ accounts */

app.use('/api/auth', noStore, authRouter)

/* ------------------------------------------------ catalogue: one source of truth */

/*
  App-level settings the client needs before it can draw anything. Kept apart
  from the catalogue payload because it is configuration rather than content —
  it changes when an operator edits .env, not when someone edits a product.
*/
app.get('/api/config', route((_req, res) => {
  res.json({ metaTourUrl: META_TOUR_URL })
}))

/* Everything the iPad needs to run offline, in one payload. */
app.get('/api/catalogue', ...readGuard, route((_req, res) => {
  res.json(cache.catalogueSnapshot())
}))

app.get('/api/products/:id', ...readGuard, route((req, res) => {
  const p = cache.getProduct(param(req, 'id'))
  if (!p) throw notFound('Product not found')
  res.json({
    ...p,
    collection: cache.getCollection(p.collectionId) ?? null,
    catalogues: cache.cataloguesForProduct(p.id),
    videos: cache.videosForProduct(p.id),
  })
}))

/* ------------------------------------------------ admin: maintaining the catalogue */

/* Every route inside is admin-only; see routes/admin.ts. */
app.use('/api/admin', adminRouter)

/* Uploading and managing real photography (admin-only inside). */
app.use('/api/assets', assetsRouter)

/*
  Serving asset bytes is PUBLIC: product photography reaches the client's own
  phone through a share page, so a session requirement here would break the
  closing ritual exactly as it would on the share page itself.
*/
/*
  THE TRAY SAMPLE — public like the photographs it is drawn from. One tile
  (or sheet) of the product at the size asked, drawn by the very code that
  lays it in a mockup (ai/mockups.ts tileSample), so the moodboard and the
  picture can never disagree about what one tile is. Under /assets, because
  in production only /assets/* is routed to this server besides the API.
*/
app.get('/assets/tile-sample/:id', route(async (req, res) => {
  const p = cache.getProduct(param(req, 'id'))
  if (!p) throw notFound('Product not found')
  const size = cleanSize(req.query.size) ?? p.size
  const webp = await tileSample(p, size)
  res.type('image/webp').set('Cache-Control', 'public, max-age=86400').send(webp)
}))

app.use('/assets', assetFileRouter)


/* ------------------------------------------------ the owner's work */

/*
  Designs and favourites — see routes/studio.ts.
  All of it is the showroom's own work, so all of it requires an account; the
  router applies requireAuth to its OWN routes internally.

  Note it is mounted without middleware here on purpose. `app.use('/api', mw,
  router)` would run `mw` for every later /api route too, which quietly put
  health checks, catalogue PDFs and video streaming behind a login.
*/
app.use('/api', studioRouter)

/* TT Moodboards: AI mockups from a board, and Rendered Mockups. The router
   applies requireAuth to its own routes, like studioRouter. */
app.use('/api', rendersRouter)
/* TT Virtual Showroom's rooms made in the studio; requireAuth per route. */
app.use('/api', showroomRouter)

/* ------------------------------------------------ iShelf: catalogue PDFs and video */

/* Brochures are generated from catalogue data, so they cannot drift from it. */
app.get('/api/catalogues/:id/file', route(async (req, res) => {
  const cat = cache.getCatalogue(param(req, 'id'))
  if (!cat) throw notFound('Catalogue not found')

  /*
    A REAL BROCHURE WINS.

    When a PDF has been uploaded for this catalogue, those bytes are what the
    owner meant to show — the generated version is a stand-in for a brochure
    that does not exist yet, not a preferred rendering. Without this the upload
    would be stored, recorded, attached, and never once served.
  */
  if (cat.fileKey) {
    const key = documentKey(cat.fileKey, 'application/pdf')

    /* On a bucket behind a CDN, get out of the way: the redirect is what
       collects R2's free egress instead of paying for this process to relay
       every byte of every brochure. */
    const direct = storage.publicUrl(key)
    if (direct) {
      res.redirect(302, direct)
      return
    }

    const bytes = await storage.get(key)
    if (bytes) {
      res.type('application/pdf')
         .set('Content-Disposition', `inline; filename="${slug(cat.title)}.pdf"`)
         .set('Cache-Control', 'public, max-age=31536000, immutable')
         .send(bytes)
      return
    }
    /* Attached but the bytes are gone: fall through and generate, so the owner
       gets a brochure rather than a 404 in front of a client. */
  }

  /*
    The cover carries a date, so it is stamped to the DAY rather than the
    instant. A timestamp would differ on every request and no two renders would
    ever share a cache key — the brochure would be redrawn for every tap.
  */
  const day = new Date().toISOString().slice(0, 10)

  const { body, hit } = await pdfCache(
    { kind: 'brochure', id: cat.id, day },
    () => renderSharePdf({
      title: cat.title,
      subtitle: cat.kind === 'collection' ? 'Collection catalogue' : 'Full product range',
      sections: [{ kind: 'catalogue', catalogueId: cat.id }],
      createdAt: `${day}T00:00:00.000Z`,
      clientName: '', projectName: '',
    }, `${PUBLIC_URL}/api/catalogues/${cat.id}/file`),
  )

  res.type('application/pdf')
     .set('Content-Disposition', `inline; filename="${slug(cat.title)}.pdf"`)
     .set('X-Cache', hit ? 'hit' : 'miss')
     .send(body)
}))

/*
  Video files live under assets/videos. Range requests are honoured so the
  in-app player can seek. A missing file returns 404 and the player shows a
  clearly-marked "asset pending" state rather than a broken control (spec §29).
*/
app.get('/api/videos/:id/file', route(async (req, res) => {
  const v = cache.getVideo(param(req, 'id'))
  if (!v) throw notFound('Video not found')

  /*
    An UPLOADED video lives in the storage adapter under a generated key, not
    on disk under assets/videos. The two are told apart by shape: an uploaded
    key always begins "video/", a seeded placeholder is a bare filename such as
    "terra.mp4". Without this branch an uploaded file resolves to
    assets/videos/video/2026-08/… — a path that cannot exist — and every
    upload reads as "asset pending" forever.

    Served whole rather than by range: the adapter's contract is get-the-object,
    and a bucket driver will hand this off to a CDN that does ranges properly.
    Local disk below keeps range support, which is what the seeded files use.
  */
  if (v.file?.startsWith('video/')) {
    const mime = v.file.endsWith('.webm') ? 'video/webm' : 'video/mp4'
    const key = documentKey(v.file, mime)

    /*
      REDIRECT WHEN THERE IS A CDN. This is the single most valuable line for a
      video: the CDN serves the bytes, honours range requests so the player can
      seek, and costs nothing in egress — while this process stays out of a
      transfer it has no reason to be in.
    */
    const direct = storage.publicUrl(key)
    if (direct) {
      res.redirect(302, direct)
      return
    }

    /*
      No CDN: stream rather than buffer. storage.get() would pull an entire
      300MB film into memory for every concurrent viewer, which is how one
      showroom video becomes an out-of-memory crash.
    */
    if (storage.getStream) {
      const stream = await storage.getStream(key)
      if (!stream) throw notFound('asset pending')
      const meta = await storage.head(key)
      res.writeHead(200, {
        ...(meta ? { 'Content-Length': meta.bytes } : {}),
        'Content-Type': mime,
        'Accept-Ranges': 'none',
        'Cache-Control': 'public, max-age=31536000, immutable',
      })
      stream.pipe(res)
      return
    }

    const bytes = await storage.get(key)
    if (!bytes) throw notFound('asset pending')
    res.writeHead(200, {
      'Content-Length': bytes.length,
      'Content-Type': mime,
      'Accept-Ranges': 'none',
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
    res.end(bytes)
    return
  }

  const path = join(ASSETS_DIR, 'videos', v.file)
  if (!existsSync(path)) throw notFound('asset pending')

  const size = statSync(path).size
  const range = req.headers.range
  const type = extname(path) === '.webm' ? 'video/webm' : 'video/mp4'

  if (range) {
    const parsed = parseRange(range, size)
    if (!parsed) {
      res.status(416).set('Content-Range', `bytes */${size}`).end()
      return
    }
    const { start, end } = parsed
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': type,
    })
    createReadStream(path, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { 'Content-Length': size, 'Content-Type': type })
  createReadStream(path).pipe(res)
}))

/* ------------------------------------------------ share: bundle → QR → page → PDF */

/*
  Step 4 of the diagram: freeze the selection and mint the QR.

  Requires an account — a share link is published content carrying the company's
  branding, so it must not be mintable by anyone who can reach the API. Sections
  are validated per-kind here so a malformed one fails now, with a usable
  message, rather than at PDF time in front of the client.
*/
app.post('/api/share', requireAuth, route(async (req, res) => {
  const input = parseBody(shareInputSchema, req.body)
  const renderProblem = await renderSectionProblem(input.sections)
  if (renderProblem) throw new ApiError(400, renderProblem)

  /* A runaway client must not be able to fill the database with share links. */
  const quota = rateLimit(`share:${req.user!.id}`, 120, 60 * 60_000)
  if (!quota.allowed) {
    res.set('Retry-After', String(quota.retryAfterSeconds))
    throw new ApiError(429, 'Too many shares created in the last hour.')
  }

  /* Signed with whoever is sharing, as they are now: the PDF says whom to call. */
  if (input.format && input.sections.some((s) => s.kind !== 'product')) {
    throw new ApiError(400, 'A tile selection can only hold tiles.')
  }
  const bundle = await createBundle({ ...input, salesName: req.user!.name, salesPhone: req.user!.phone })
  const url = `${PUBLIC_URL}/s/${bundle.id}`
  const qr = await QRCode.toDataURL(url, {
    margin: 1, width: 900, errorCorrectionLevel: 'M',
    color: { dark: '#17130f', light: '#ffffff' },
  })
  res.json({ id: bundle.id, url, qr, createdAt: bundle.createdAt })
}))

/*
  Steps 6 and 7 are PUBLIC and must stay that way. The client scans a QR with
  their own phone; meeting a login screen there would break the closing ritual
  the whole app builds toward (spec §11). The link's secrecy is its 8-character
  random id, plus optional expiry and revocation.
*/

/*
  Anyone holding a link can open it, and a PDF is real work to draw, so the
  public routes are limited per visitor — enough for a client re-opening their
  link many times, not enough to walk the id space or to hammer the renderer.
*/
const publicShareLimit: RequestHandler = (req, res, next) => {
  const quota = rateLimit(`public:${req.ip ?? 'unknown'}`, 240, 60_000)
  if (!quota.allowed) {
    res.set('Retry-After', String(quota.retryAfterSeconds))
    next(new ApiError(429, 'Too many requests. Try again in a moment.'))
    return
  }
  next()
}
app.use('/s', publicShareLimit)

/* Step 6: the page that opens on the client's phone. */
app.get('/s/:id', route(async (req, res) => {
  const bundle = await getBundle(param(req, 'id'))
  if (!bundle) {
    res.status(404).type('html').send(expiredPage())
    return
  }
  recordOpen(bundle.id)
  await attachRenders(bundle.sections as never[], { withImages: false })
  res.type('html').send(renderLandingPage(bundle, {
    pdfUrl: `${PUBLIC_URL}/s/${bundle.id}/pdf`,
    shareUrl: `${PUBLIC_URL}/s/${bundle.id}`,
  }))
}))

/* Step 7: the download. */
app.get('/s/:id/pdf', route(async (req, res) => {
  const bundle = await getBundle(param(req, 'id'))
  if (!bundle) throw notFound('This link is no longer available')

  const { body, hit, key } = await pdfCache(
    {
      kind: 'share', id: bundle.id, title: bundle.title, subtitle: bundle.subtitle,
      clientName: bundle.clientName, projectName: bundle.projectName,
      format: bundle.format, salesName: bundle.salesName, salesPhone: bundle.salesPhone,
      createdAt: bundle.createdAt, sections: bundle.sections,
    },
    async () => {
      await attachRenders(bundle.sections as never[], { withImages: true })
      return renderSharePdf(bundle, `${PUBLIC_URL}/s/${bundle.id}`)
    },
  )

  /*
    The cache key already encodes the catalogue fingerprint, so it doubles as a
    correct ETag: a client re-opening their link on a phone re-downloads only
    when the document has genuinely changed.
  */
  const etag = `"${key.split('/').pop()?.replace('.pdf', '')}"`
  if (req.headers['if-none-match'] === etag) {
    res.status(304).end()
    return
  }

  /*
    INLINE, so the link opens the PDF in the phone's own viewer. As an
    attachment, WhatsApp's in-app browser and iOS Safari filed it away as a
    download and the customer saw "nothing happen". ?download=1 still saves it.
  */
  res.type('application/pdf')
     .set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${slug(bundle.title)}.pdf"`)
     .set('ETag', etag)
     .set('X-Cache', hit ? 'hit' : 'miss')
     .send(body)
}))

/*
  A board's picture, for the page above. It is composed from the catalogue at
  request time and cached on the same fingerprint as the PDF, so the tiles and
  names on it are never older than the specifications beside it.

  Boards are numbered in the order the page shows them, which is the order
  foldBoards produces for this bundle — the page and this route cannot
  disagree because they ask the same function.
*/
app.get('/s/:id/board/:n.jpg', route(async (req, res) => {
  const bundle = await getBundle(param(req, 'id'))
  if (!bundle) throw notFound('This link is no longer available')

  const n = Number(param(req, 'n'))
  await attachRenders(bundle.sections as never[], { withImages: false })
  const board = Number.isInteger(n) && n >= 0
    ? foldBoards(bundle.sections as never[]).filter(isBoard)[n]
    : undefined
  if (!board || board.productIds.length === 0) throw notFound('That board is not in this share')

  const { body, key } = await pdfCache(
    { kind: 'board', id: bundle.id, n, title: board.title, productIds: board.productIds },
    async () => {
      const picture = await boardImageFor(board, { width: 1080, codeOnly: true })
      if (!picture) throw notFound('That board has no tiles to show')
      return picture
    },
    { ext: 'jpg', type: 'image/jpeg' },
  )

  const etag = `"${key.split('/').pop()?.replace('.jpg', '')}"`
  if (req.headers['if-none-match'] === etag) { res.status(304).end(); return }
  res.type('image/jpeg').set('ETag', etag).set('Cache-Control', 'public, max-age=300').send(body)
}))

/* Owner-facing: what has been sent out, and did the client open it? */
app.get('/api/shares', requireAuth, route(async (_req, res) => {
  res.json(await listBundles())
}))

app.post('/api/shares/:id/revoke', requireAuth, route(async (req, res) => {
  const ok = await revokeBundle(param(req, 'id'))
  if (!ok) throw notFound('Share not found')
  res.json({ revoked: true })
}))

/* ------------------------------------------------ health */

/*
  THE USAGE DASHBOARD'S NUMBERS — how many AI images have been generated:
  total, this year, month, week and today, plus the last 30 days and 12
  months. Read by the separate, static usage dashboard on its own host
  (usage-dashboard/), which has no login, so this is public too — and it
  returns COUNTS ONLY: no names, tiles, boards, users or keys.

  USAGE_DASHBOARD_ORIGIN lists the dashboard's address(es); browsers on any
  other site are not given the numbers. Unset, any site may read them (they
  are only counts). PUBLIC_USAGE=off turns the endpoint off. Cached for a
  minute so a dashboard left open costs nothing.
*/
let usageCache: { at: number; body: unknown } | null = null
app.get('/api/public/generations', route(async (req, res) => {
  if (/^(0|false|no|off)$/i.test(process.env.PUBLIC_USAGE?.trim() ?? '')) throw notFound('No such endpoint')
  const allowed = (process.env.USAGE_DASHBOARD_ORIGIN ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)
  const origin = req.get('origin')
  if (!allowed.length) res.set('Access-Control-Allow-Origin', '*')
  else if (origin && allowed.includes(origin)) { res.set('Access-Control-Allow-Origin', origin); res.set('Vary', 'Origin') }
  if (!usageCache || Date.now() - usageCache.at > 60_000) usageCache = { at: Date.now(), body: await generationCounts() }
  res.set('Cache-Control', 'public, max-age=60')
  res.json(usageCache.body)
}))

app.get('/api/health', route(async (req, res) => {
  /* "Is it up, and can it reach its database?" — what a monitor or a proxy asks. */
  let accounts: number
  try {
    accounts = await countUsers()
  } catch (err) {
    console.error('[health] the database is not reachable:', err)
    res.status(503).json({ ok: false, error: 'The database is not reachable.' })
    return
  }
  /* Anyone may ask whether the server is up. What is in it — how many
     accounts, the public address — is for an Admin only. */
  if (req.user?.role !== 'admin') {
    res.json({ ok: true })
    return
  }
  const snap = cache.catalogueSnapshot()
  res.json({
    ok: true,
    publicUrl: PUBLIC_URL,
    auth: {
      accounts,
      readsRequireAuth: true,
      /* Surfaced rather than buried: with no accounts, nobody can sign in, so
         no one can create a share or edit anything. */
      needsSetup: accounts === 0,
    },
    catalogue: {
      products: snap.products.length,
      collections: snap.collections.length,
      rooms: snap.rooms.length,
    },
  })
}))

app.use(() => { throw notFound('No such endpoint') })
app.use(errorHandler)

/* ------------------------------------------------ boot */

/* A new database has no tables until `npm run db:migrate`: say so, in words. */
await assertSchemaReady()

/* Tidying that is safe to repeat (db/upkeep.ts) — BEFORE the cache is warmed,
   so the first catalogue served already carries every moodboard's number. */
{
  const cleared = await clearPendingRequests()
  if (cleared) console.log(`  accounts : cleared ${cleared} old request(s) to join — Admins create logins now`)
  const numbered = await numberMoodboards()
  if (numbered) console.log(`  boards   : numbered ${numbered} moodboard(s)`)
  const stuck = await recoverInterrupted()
  if (stuck) console.log(`  showroom : ${stuck} 360° room(s) were interrupted — marked to try again`)
}

/*
  The catalogue cache is warmed before the port opens, so the first request of
  the day is as fast as the thousandth and never races an empty snapshot.
*/
await cache.warm()


/* Report a broken bucket at boot, not on the first upload. */
await verifyStorage()

/*
  Sessions that expired a week ago are of no use to anyone.

  Repeated daily, not only at boot: a showroom server is started once and left
  running for months, so a boot-only sweep would let dead rows accumulate for
  the whole of that time. unref() keeps the timer from holding the process
  open when the server is asked to shut down.
*/
const DAILY = 24 * 60 * 60 * 1000
const sweep = () => void purgeExpiredSessions()
  .catch(() => { /* housekeeping is best-effort */ })
sweep()
setInterval(sweep, DAILY).unref()

/* Cached PDFs from older catalogue versions are already unreachable — their
   keys can never be regenerated — so this only reclaims disk. */
void pruneStale()
  .then((n) => { if (n > 0) console.log(`  pdf cache : cleared ${n} stale version(s)`) })
  .catch(() => { /* housekeeping is best-effort */ })

/*
  Exported so tests can drive the real routing table — the same middleware
  order, the same guards, the same error handler — instead of a stand-in that
  would drift from it. Everything above has already run by this point, so an
  importer gets a fully warmed app.
*/
export { app }

/*
  Under test the port stays shut. Binding 4000 would collide with a dev server
  the owner already has running, and supertest gives each test an ephemeral
  port of its own anyway.
*/
if (process.env.NODE_ENV === 'test') {
  console.log('[test] listener suppressed')
} else {

const server = app.listen(PORT, '0.0.0.0', async () => {
  const snap = cache.catalogueSnapshot()
  console.log(`Tile Theory backend on ${PUBLIC_URL}`)
  console.log(`  catalogue : ${snap.products.length} products · ${snap.collections.length} collections`)
  console.log(`  shelf     : ${snap.catalogues.length} catalogues · ${snap.videos.length} videos`)
  console.log(`  studio    : ${snap.rooms.length} rooms · ${snap.moodboards.length} boards`)

  const accounts = await countUsers().catch(() => 0)
  if (accounts === 0) {
    console.log('')
    console.log('  NO ACCOUNTS YET — nobody can sign in, so nothing can be created or edited.')
    console.log('  Create the first administrator:')
    console.log('    npm run auth:create-admin -- you@example.com')
  } else {
    console.log(`  accounts  : ${accounts} · every screen needs a login`)
  }

  /*
    Whether an invitation will actually reach anyone.

    The console driver is a legitimate way to run — but it is silent about it,
    and an admin who clicks "invite" and hears nothing back from the recipient
    has no way to tell which half failed. Stated on every boot, like storage.
  */
  console.log(
    mailer.name === 'console'
      ? '  email     : NOT SENT — links are logged for an admin to relay by hand'
      : `  email     : ${mailer.name} · from ${process.env.MAIL_FROM}`,
  )

  /*
    The typeface share boards and PDFs are drawn in. Montserrat is not bundled
    (a font is a licensed file), so a bare server may have only a system face —
    or none, in which case a board picture has no lettering at all. Said on
    every boot, because nothing else would say it until a client saw the result.
  */
  const regular = face('regular')
  console.log(
    !regular ? '  typeface  : NONE FOUND — board pictures would have no lettering. See DEPLOYMENT.md → Fonts'
      : regular.brand ? `  typeface  : ${regular.family} (brand face)`
        : `  typeface  : ${regular.family} (a system font) — add Montserrat to backend/assets/fonts for the brand face`,
  )

  /* How someone new gets in, stated on every boot. */
  console.log('  logins    : made by an Admin only (Admin → Users) — no sign-up')
})

/* A port already in use is the commonest way to fail to start; say so plainly. */
server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Stop the other process, or set PORT to a free one.`
    : `The server could not start: ${err.message}`)
  process.exit(1)
})

/*
  SHUTTING DOWN WITHOUT DROPPING WORK.

  A process manager stops this with SIGTERM (a deploy, a restart, a reboot).
  Stop taking new connections, let requests already running finish — a PDF half
  way out to a client's phone, an upload half stored — and only then exit; if
  something will not finish, leave anyway after a grace period so a restart can
  never hang. A 360° room still being drawn is simply marked to try again on the
  next start (recoverInterrupted above).
*/
const GRACE_MS = 15_000
let stopping = false
const shutdown = (signal: string) => {
  if (stopping) return
  stopping = true
  console.log(`${signal} received — finishing open requests, then stopping`)
  server.close((err) => {
    if (err) console.error('[shutdown] error while closing:', err)
    process.exit(err ? 1 : 0)
  })
  server.closeIdleConnections?.()
  setTimeout(() => {
    console.error(`[shutdown] still busy after ${GRACE_MS / 1000}s — leaving anyway`)
    process.exit(1)
  }, GRACE_MS).unref()
}
process.once('SIGTERM', () => shutdown('SIGTERM'))
process.once('SIGINT', () => shutdown('SIGINT'))

/*
  What happens to a failure nobody caught. A rejected promise in a background
  job (a 360° room, a cache sweep) must not take the whole showroom down, but it
  must not vanish either: it is logged with its stack. An uncaught exception
  means the process state can no longer be trusted, so it is logged and the
  process leaves — the process manager's restart policy brings it back clean.
*/
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason)
})
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException] exiting so the process manager can restart a clean server:', err)
  process.exit(1)
})

}

/* ------------------------------------------------ helpers */

const slug = (s: string) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tile-theory'

/*
  Parses a single byte range (RFC 7233). Returns null when unsatisfiable, so the
  caller can answer 416.

  The suffix form — "bytes=-500", meaning the LAST 500 bytes — matters here and
  is easy to get wrong: iOS media players use it to fetch the moov atom at the
  end of an MP4 before they will play anything. Treating it as "0 to 500" hands
  back the wrong bytes and the video never starts.
*/
function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, rawStart = '', rawEnd = ''] = match

  let start: number
  let end: number

  if (rawStart === '') {
    if (rawEnd === '') return null           // "bytes=-" is meaningless
    const suffixLength = Number.parseInt(rawEnd, 10)
    if (suffixLength <= 0) return null
    start = Math.max(0, size - suffixLength) // last N bytes
    end = size - 1
  } else {
    start = Number.parseInt(rawStart, 10)
    end = rawEnd === '' ? size - 1 : Number.parseInt(rawEnd, 10)
  }

  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  if (start >= size || start < 0 || end < start) return null
  return { start, end: Math.min(end, size - 1) }
}

function expiredPage() {
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
  <div style="font-family:-apple-system,system-ui,sans-serif;background:#f4f1ec;color:#17130f;min-height:100vh;display:grid;place-items:center;text-align:center;padding:24px">
    <div><div style="font-size:12px;font-weight:700;letter-spacing:.28em">H Y B R I D</div>
    <h1 style="margin-top:18px;font-size:22px">This link is no longer available</h1>
    <p style="color:#6d655c;margin-top:10px;font-size:15px">Ask for a new QR code in the showroom.</p></div>
  </div>`
}

