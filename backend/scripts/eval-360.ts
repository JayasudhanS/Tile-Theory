import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { ROOT } from '../src/config.js'
import { storage } from '../src/storage/index.js'
import * as cache from '../src/repo/cache.js'
import type { ApiProduct } from '../src/repo/catalogue.js'
import { laidTile } from '../src/ai/mockups.js'
import { makeMockupPicture } from '../src/ai/mockupPicture.js'
import { validatePanorama, VALIDATION_VERSION, LIMITS, type Validation } from '../src/ai/panoramaValidate.js'
import { PROMPT_VERSION } from '../src/ai/panoramaPrompt.js'
import { imageAiStatus } from '../src/ai/imageGen.js'
import { createRoom, getRoom, listRooms, type ShowroomRoomRow } from '../src/showroom/studioRooms.js'
import { runsFor, type PanoramaRunRow } from '../src/showroom/panoramaRuns.js'

/*
  THE 360° EVALUATION SUITE.

    npm run eval:360 -- --existing
        Scores every finished room already in TT Virtual Showroom against the
        picture it was made from. Free: no AI request. This is what the
        validation limits were set from.

    npm run eval:360 -- --generate 2 --confirm-cost
        Makes real test rooms — a mockup from the catalogue's own tiles, then
        its 360°, through exactly the app's own pipeline — for the first N of
        the eight benchmark categories, and scores them. Each one is a paid
        mockup AND a paid 360°, so it refuses to run without --confirm-cost.
        The rooms it makes stay in the showroom (named "Eval · …") so they can
        be looked at in the viewer; remove them there when done.

  Both write docs/eval/360-<mode>-<timestamp>.md and .json: per room the
  original and panorama keys, model, prompt version, timings, cost and every
  validation metric. Nothing here claims a room is good because it was made —
  the numbers and the pictures are the evidence.
*/

const BENCHMARK = [
  { category: 'Living room', brief: 'A modern living room: a low sofa, a media wall, warm daylight from a large window.' },
  { category: 'Bedroom', brief: 'A luxury bedroom: an upholstered bed against a panelled wall, bedside lamps, soft evening light.' },
  { category: 'Kitchen', brief: 'A contemporary kitchen: handleless cabinets, an island with stools, pendant lights.' },
  { category: 'Bathroom', brief: 'A minimalist bathroom: a floating vanity, a walk-in shower with glass, a large mirror.' },
  { category: 'Living room', brief: 'A traditional Indian living room: carved teak furniture, brass accents, jaali screens, warm light.' },
  { category: 'Living room', brief: 'A tile-focused living room: the floor and a full feature wall in tile, minimal furniture so the tiles lead.' },
  { category: 'Living room', brief: 'A small apartment living space: a compact sofa, a dining nook, a balcony door.' },
  { category: 'Living room', brief: 'A large luxury living hall: double-height ceiling, a chandelier, generous seating groups.' },
]

const args = process.argv.slice(2)
const flag = (n: string) => args.includes(n)
const value = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = join(ROOT, '..', 'docs', 'eval')

interface Row {
  room: string
  name: string
  category: string
  original: string
  panorama: string | null
  run?: Pick<PanoramaRunRow, 'model' | 'promptVersion' | 'costUsd' | 'timings' | 'status' | 'failureCategory' | 'attempt'> | null
  analysisSource?: string | null
  validation: Validation | null
  note?: string
}

async function floorFace(room: ShowroomRoomRow): Promise<Buffer | null> {
  const pl = room.placements.find((p) => p.surface === 'Floor')
  const product = pl ? cache.getProduct(pl.productId) : undefined
  if (!product) return null
  const { tile } = await laidTile(product, pl!.size)
  return sharp(tile.face.data, { raw: { width: tile.face.width, height: tile.face.height, channels: 3 } }).png().toBuffer()
}

async function score(room: ShowroomRoomRow): Promise<Row> {
  const base: Row = { room: room.id, name: room.name, category: room.category, original: room.imageKey, panorama: room.panoKey, validation: null }
  if (!room.panoKey) return { ...base, note: `no 360° (${room.status}${room.error ? `: ${room.error}` : ''})` }
  const pano = await storage.get(`${room.panoKey}/full.webp`)
  const original = await storage.get(`${room.imageKey}/full.webp`)
  if (!pano || !original) return { ...base, note: 'a picture is missing from storage' }
  const { data, info } = await sharp(pano, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const [run] = (await runsFor(room.id)).filter((r) => r.status === 'completed')
  const analysis = run?.analysis as { geometry?: { fovDeg?: number }; source?: string } | null | undefined
  const validation = await validatePanorama({
    raw: { data, width: info.width, height: info.height, channels: info.channels },
    /* The model's own seam is only known for runs logged since the run table existed. */
    seamRaw: (run?.validation as Validation | null)?.metrics?.seamRaw ?? null,
    original,
    fovDeg: analysis?.geometry?.fovDeg,
    floorFace: await floorFace(room),
  })
  return {
    ...base,
    validation,
    analysisSource: analysis?.source ?? null,
    run: run ? { model: run.model, promptVersion: run.promptVersion, costUsd: run.costUsd, timings: run.timings, status: run.status, failureCategory: run.failureCategory, attempt: run.attempt } : null,
  }
}

/* A floor tile and a wall tile for a test room: catalogue tiles with real photographs where there are any. */
function pickTiles(i: number): ApiProduct[] {
  const all = cache.allProducts().filter((p) => p.status === 'published')
  const withPhoto = all.filter((p) => p.images.length > 0)
  const pool = withPhoto.length >= 2 ? withPhoto : all
  const a = pool[(i * 2) % pool.length]!
  const b = pool[(i * 2 + 1) % pool.length]!
  return a.id === b.id ? [a] : [a, b]
}

async function waitFor(id: string, limitMs = 15 * 60_000): Promise<ShowroomRoomRow | undefined> {
  const end = Date.now() + limitMs
  for (;;) {
    const r = await getRoom(id)
    if (!r || r.status !== 'generating' || Date.now() > end) return r
    await new Promise((res) => setTimeout(res, 5000))
  }
}

async function generate(n: number): Promise<Row[]> {
  const status = imageAiStatus()
  if (!status.configured || status.provider === 'mock') throw new Error(`A paid run needs a real provider; this server has ${status.provider ?? 'none'}.`)
  const rows: Row[] = []
  for (const [i, b] of BENCHMARK.slice(0, n).entries()) {
    const products = pickTiles(i)
    console.log(`\n[${i + 1}/${n}] ${b.category} — ${products.map((p) => p.code).join(' + ')}`)
    const t0 = Date.now()
    const pic = await makeMockupPicture({ productIds: products.map((p) => p.id), products, description: b.brief })
    console.log(`  mockup  ${Math.round((Date.now() - t0) / 1000)}s  ${pic.generated.model}`)
    const room = await createRoom({
      name: `Eval · ${b.brief.split(':')[0]}`,
      category: b.category,
      description: b.brief,
      imageKey: pic.asset.storageKey,
      productIds: products.map((p) => p.id),
      placements: pic.placements,
      source: 'eval',
      boardId: null,
      createdBy: 'eval-360',
    })
    const done = await waitFor(room.id)
    console.log(`  360°    ${done?.status}${done?.error ? ` — ${done.error}` : ''}`)
    rows.push({ ...(await score(done ?? room)), note: `mockup ${Math.round((Date.now() - t0) / 1000)}s total incl. 360°` })
  }
  return rows
}

function report(mode: string, rows: Row[]): string {
  const f = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? '—' : Number(v).toFixed(d))
  const lines = [
    `# 360° evaluation — ${mode}`,
    '',
    `Run ${new Date().toISOString()} · prompt ${PROMPT_VERSION} · validation ${VALIDATION_VERSION}`,
    '',
    `Limits: consistency ≥ ${LIMITS.minConsistency}, halves correlation ≤ ${LIMITS.maxHalfCorrelation}, blank ≤ ${LIMITS.maxBlank}, raw seam ≤ ${LIMITS.maxSeamRaw}, floor-vs-tile ΔE ≤ ${LIMITS.maxTileDeltaE} (soft).`,
    '',
    '| Room | Category | Size | Score | Pass | Consistency (colour / structure) | Halves / mirror | Seam raw → after | Floor ΔE | Blank | Analysis | Model · prompt | Cost | Time |',
    '|---|---|---|---:|---|---|---|---|---:|---:|---|---|---:|---:|',
    ...rows.map((r) => {
      const v = r.validation
      const m = v?.metrics
      return `| ${r.name} | ${r.category} | ${m ? `${m.width}×${m.height}` : '—'} | ${v?.score ?? '—'} | ${v ? (v.ok ? 'yes' : `no: ${v.failures.join(', ')}`) : (r.note ?? '—')}${v?.warnings.length ? ` (warn: ${v.warnings.join(', ')})` : ''} | ` +
        `${f(m?.consistency)} (${f(m?.colourSimilarity)} / ${f(m?.structureSimilarity)}) | ${f(m?.halfCorrelation)} / ${f(m?.mirrorCorrelation)} | ${f(m?.seamRaw)} → ${f(m?.seamAfter)} | ${f(m?.tileDeltaE, 1)} | ${f(m?.blank, 4)} | ` +
        `${r.analysisSource ?? '—'} | ${r.run ? `${r.run.model ?? '—'} · ${r.run.promptVersion}` : 'before run logging'} | ${r.run?.costUsd != null ? `$${r.run.costUsd.toFixed(3)}` : '—'} | ${r.run?.timings?.total ? `${Math.round(r.run.timings.total / 1000)}s` : '—'} |`
    }),
    '',
    'Scores are measurements, not opinions: look at each panorama in TT Virtual Showroom before trusting a number.',
  ]
  return lines.join('\n')
}

const mode = flag('--existing') ? 'existing' : flag('--generate') ? 'generate' : null
if (!mode) {
  console.log('Usage: npm run eval:360 -- --existing   |   npm run eval:360 -- --generate <n> --confirm-cost')
  process.exit(1)
}
await cache.warm()
let rows: Row[]
if (mode === 'existing') {
  const rooms = (await listRooms()).filter((r) => r.status === 'ready')
  rows = []
  for (const r of rooms) {
    const row = await getRoom(r.id)
    if (row) { rows.push(await score(row)); console.log(`  scored ${r.name}`) }
  }
} else {
  if (!flag('--confirm-cost')) {
    console.log('Each test room is a paid mockup and a paid 360°. Add --confirm-cost to run it.')
    process.exit(1)
  }
  const n = Math.max(1, Math.min(BENCHMARK.length, Number(value('--generate')) || 1))
  rows = await generate(n)
}
mkdirSync(outDir, { recursive: true })
const base = join(outDir, `360-${mode}-${stamp}`)
writeFileSync(`${base}.json`, JSON.stringify(rows, null, 2))
writeFileSync(`${base}.md`, report(mode, rows))
console.log(`\nWrote ${base}.md and .json`)
process.exit(0)
