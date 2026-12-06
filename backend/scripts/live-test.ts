import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { ROOT } from '../src/config.js'
import * as catalogue from '../src/repo/catalogue.js'
import { generateImage } from '../src/ai/imageGen.js'
import { buildPrompt, placementsFor, stageReference, surfacesFor, tileFace, tileReference } from '../src/ai/mockups.js'
import { enhanceImage } from '../src/ai/enhance.js'
import { floorCount, roomFromBrief, tileSizeFromBrief } from '../src/ai/roomSpec.js'
import { renderLayers } from '../src/ai/tileStage.js'
import { lockTiles } from '../src/ai/tileLock.js'

/*
  ONE LIVE MOCKUP, kept on disk to look at — the same steps as
  ai/mockupPicture.ts, but nothing is stored in the showroom.

    npx tsx scripts/live-test.ts            free: builds the references only
    npx tsx scripts/live-test.ts --go       ONE paid image request

  Writes docs/eval/live/: the layout the model was shown, the picture as the
  model drew it, the picture before and after the tile detail lock, where the
  lock acted, and a page comparing them.
*/
const go = process.argv.includes('--go')
/* --reuse: finish the picture already saved as 2-model.jpg again — free. */
const reuse = process.argv.includes('--reuse')
const brief = 'A bright 10 x 10 ft bathroom with 1 x 1 ft floor tiles, a wooden vanity with a round mirror, and a window with soft daylight'
const OUT = join(ROOT, '..', 'docs', 'eval', 'live')
mkdirSync(OUT, { recursive: true })

const { products: all } = await catalogue.getFullCatalogue() as { products: catalogue.ApiProduct[] }
const withPhoto: catalogue.ApiProduct[] = []
for (const p of all) {
  if (withPhoto.length >= 2) break
  if (!(await tileFace(p)).drawn) withPhoto.push(p)
}
if (withPhoto.length === 0) throw new Error('No tile in the local catalogue has a photograph in storage.')
const products = withPhoto
const ids = products.map((p) => p.id)
const sizes: Record<string, string> = {}
const said = tileSizeFromBrief(brief)
if (said) sizes[ids[said.surface === 'Walls' ? 1 : 0] ?? ids[0]!] = said.size
const placements = placementsFor(ids, sizes)
const placed = placements.map((pl, i) => ({ surface: pl.surface, product: products[i]!, size: pl.size }))
const room = roomFromBrief(brief)
const floorSize = placed[0]!.size ?? placed[0]!.product.size
console.log(`tiles   : ${placed.map((p) => `${p.surface} = ${p.product.name} (${p.size ?? p.product.size})`).join(' · ')}`)
console.log(`room    : ${room.label} = ${room.widthM} × ${room.depthM} m · floor ${floorCount(room, floorSize)?.label}`)

const layout = await stageReference(placed, room)
const refs = await Promise.all(products.map((p, i) => tileReference(p, placements[i]!.size)))
await sharp(layout.data).jpeg({ quality: 92 }).toFile(join(OUT, '1-layout.jpg'))
const prompt = buildPrompt({ description: brief, placed, hasRoom: false, stage: true, laidTiles: products.filter((_, i) => refs[i]!.laid).map((p) => p.id), room })
writeFileSync(join(OUT, 'prompt.txt'), prompt)
if (!go && !reuse) { console.log(`references built in ${OUT} — nothing was requested. Add --go for one paid picture.`); process.exit(0) }

const t0 = Date.now()
const generated = reuse
  ? { data: readFileSync(join(OUT, '2-model.jpg')), model: 'saved picture', usage: undefined as undefined | { inputTextTokens?: number; inputImageTokens?: number; outputTokens?: number } }
  : await generateImage({ prompt, images: [layout, ...refs], aspect: '3:2' })
const tModel = Date.now() - t0
const u = generated.usage
const cost = u ? ((u.inputTextTokens ?? 0) * 5 + (u.inputImageTokens ?? 0) * 8 + (u.outputTokens ?? 0) * 30) / 1e6 : null
console.log(`model   : ${generated.model} in ${(tModel / 1000).toFixed(1)}s · tokens ${JSON.stringify(u ?? {})} · ≈ $${cost?.toFixed(4) ?? '?'} at the documented rates`)
if (!reuse) await sharp(generated.data).jpeg({ quality: 95 }).toFile(join(OUT, '2-model.jpg'))

const t1 = Date.now()
const up = await enhanceImage(generated.data, { maxLongSide: 2400, fast: true })
const { data, info } = await sharp(up.data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
const layers = renderLayers(await surfacesFor(placed, 1536), { kind: 'flat', room }, info.width, info.height)
const locked = lockTiles({ data, width: info.width, height: info.height }, layers)
console.log(`finish  : ${Date.now() - t1}ms · ${info.width}×${info.height} · tile detail on ${(locked.coverage * 100).toFixed(1)}% of the tiled area · agreement with the layout ${(locked.agreement * 100).toFixed(0)}% · shift ${locked.shift}px`)

const raw = { raw: { width: info.width, height: info.height, channels: 3 as const } }
await sharp(data, raw).jpeg({ quality: 95 }).toFile(join(OUT, '3-before-lock.jpg'))
await sharp(locked.data, raw).jpeg({ quality: 95 }).toFile(join(OUT, '4-after-lock.jpg'))
await sharp(Buffer.from(locked.mask), { raw: { width: info.width, height: info.height, channels: 1 } }).jpeg({ quality: 85 }).toFile(join(OUT, '5-where-lock-acted.jpg'))
await sharp(layers.albedo, raw).jpeg({ quality: 92 }).toFile(join(OUT, '6-real-tile-layers.jpg'))

writeFileSync(join(OUT, 'result.json'), JSON.stringify({
  brief, room, floor: floorCount(room, floorSize), tiles: placed.map((p) => ({ surface: p.surface, name: p.product.name, size: p.size ?? p.product.size })),
  model: generated.model, modelSeconds: tModel / 1000, usage: u ?? null, costUsd: cost,
  lock: { coverage: locked.coverage, agreement: locked.agreement, shiftPx: locked.shift, tiledShare: locked.tiled },
}, null, 2))
const fig = (file: string, cap: string) => `<figure><a href="${file}"><img src="${file}" loading="lazy"></a><figcaption>${cap}</figcaption></figure>`
writeFileSync(join(OUT, 'index.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tile Theory — live test</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px;background:#f6f4f0;color:#222}h1{font-size:20px;margin:0 0 4px}p{margin:4px 0 16px;color:#555}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:18px}figure{margin:0;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 4px #0002}
img{display:block;width:100%}figcaption{padding:10px 14px;font-weight:600}</style>
<h1>Live test — ${brief}</h1>
<p>Room ${room.label} (${room.widthM} × ${room.depthM} m) · floor ${floorCount(room, floorSize)?.label} · ${generated.model}, ${(tModel / 1000).toFixed(0)} s${cost ? `, about $${cost.toFixed(3)}` : ''} · the picture agrees with the layout on ${(locked.agreement * 100).toFixed(0)}% of it, so tile detail was restored on ${(locked.coverage * 100).toFixed(0)}% of the tiled area. Click a picture for full size.</p>
<div class="grid">
${fig('1-layout.jpg', '1 · The layout the AI was shown (drawn by the app, exact scale)')}
${fig('2-model.jpg', '2 · What the AI drew')}
${fig('3-before-lock.jpg', '3 · Resized to kept size, before the tile detail lock')}
${fig('4-after-lock.jpg', '4 · Final: after the tile detail lock')}
${fig('5-where-lock-acted.jpg', '5 · Where the lock acted (white = real tile detail put back)')}
${fig('6-real-tile-layers.jpg', '6 · The real tile, projected (what detail is taken from)')}
</div>`)
console.log(`saved   : ${OUT}`)
process.exit(0)
