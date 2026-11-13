import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { db } from '../src/db/client.js'
import { users } from '../src/db/schema.js'
import { createSession } from '../src/auth/sessions.js'
import * as assetsRepo from '../src/repo/assets.js'

/*
  npx tsx scripts/import-cc0-samples.ts <folder> <admin-email>

  The starter catalogue for handover: real photographed surfaces from
  ambientCG (ambientcg.com, CC0 1.0 — free for commercial use, no attribution
  required), added through the app's own admin API so every picture goes
  through the normal upload pipeline (a 1600 px photo and a seamless texture
  the AI lays at true scale). Each tile's description records which texture it
  is, so nobody mistakes it for a supplier's product code.

  <folder> holds one unzipped ambientCG "<Asset>_2K-JPG" set per asset.
  Safe to run again: tiles already added are skipped. --retexture re-uploads
  the seamless texture of tiles already added (after the texture size grows).
*/

interface Spec {
  code: string; name: string; collection: string; type: string; finish: string; colour: string; size: string; category: string
}
const SPEC: Record<string, Spec> = {
  Marble021: { code: 'MA-001', name: 'Bianco Statuario', collection: 'Marble', type: 'Marble', finish: 'Polished', colour: 'White', size: '1200x2400', category: 'Floor & wall' },
  Marble012: { code: 'MA-002', name: 'Grigio Venato', collection: 'Marble', type: 'Marble', finish: 'Honed', colour: 'Grey', size: '1200x1200', category: 'Floor & wall' },
  Marble016: { code: 'MA-003', name: 'Nero Fine Vein', collection: 'Marble', type: 'Marble', finish: 'Polished', colour: 'Black', size: '1200x1200', category: 'Floor & wall' },
  Marble006: { code: 'MA-004', name: 'Nero Venato', collection: 'Marble', type: 'Marble', finish: 'Polished', colour: 'Black', size: '1200x2400', category: 'Feature wall' },
  Onyx015: { code: 'ON-001', name: 'Onyx Silver', collection: 'Onyx', type: 'Onyx', finish: 'Polished', colour: 'White', size: '1200x2400', category: 'Feature wall' },
  Onyx013: { code: 'ON-002', name: 'Onyx Bronze', collection: 'Onyx', type: 'Onyx', finish: 'Polished', colour: 'Black', size: '1200x2400', category: 'Feature wall' },
  Travertine009: { code: 'TR-001', name: 'Travertine Classic', collection: 'Travertine', type: 'Travertine', finish: 'Honed', colour: 'Beige', size: '600x1200', category: 'Floor & wall' },
  Travertine005: { code: 'TR-002', name: 'Travertine Walnut', collection: 'Travertine', type: 'Travertine', finish: 'Honed', colour: 'Brown', size: '600x1200', category: 'Floor & wall' },
  Terrazzo013: { code: 'TZ-001', name: 'Terrazzo Multi Chip', collection: 'Terrazzo', type: 'Terrazzo', finish: 'Matt', colour: 'White', size: '600x600', category: 'Floor' },
  Terrazzo005: { code: 'TZ-002', name: 'Terrazzo Grey Chip', collection: 'Terrazzo', type: 'Terrazzo', finish: 'Matt', colour: 'Grey', size: '600x600', category: 'Floor' },
  Granite002A: { code: 'GR-001', name: 'Granite Salt & Pepper', collection: 'Granite', type: 'Granite', finish: 'Polished', colour: 'Grey', size: '800x800', category: 'Floor' },
  Concrete034: { code: 'CO-001', name: 'Concrete Light Grey', collection: 'Concrete', type: 'Concrete look', finish: 'Matt', colour: 'Grey', size: '1200x1200', category: 'Floor & wall' },
  Concrete048: { code: 'CO-002', name: 'Concrete Warm Beige', collection: 'Concrete', type: 'Concrete look', finish: 'Matt', colour: 'Beige', size: '1200x1200', category: 'Floor & wall' },
  WoodFloor070: { code: 'WD-001', name: 'Oak Natural Plank', collection: 'Wood Look', type: 'Wood look', finish: 'Natural', colour: 'Beige', size: '200x1200', category: 'Floor' },
}
const STORIES: Record<string, string> = {
  Marble: 'Veined marble surfaces, white to deep black, for floors and statement walls.',
  Onyx: 'Onyx with flowing bands, for feature walls.',
  Travertine: 'Banded travertine in classic and walnut tones.',
  Terrazzo: 'Chipped terrazzo for hard-wearing floors.',
  Granite: 'Speckled granite for floors and counters.',
  Concrete: 'Soft concrete-look surfaces in grey and warm beige.',
  'Wood Look': 'Wood-look planks with real oak grain.',
}

const [folder, email] = process.argv.slice(2)
if (!folder || !email) { console.log('Usage: tsx scripts/import-cc0-samples.ts <folder> <admin-email>'); process.exit(1) }
const API = process.env.IMPORT_API ?? 'http://localhost:4000'

const [admin] = await db.select().from(users).where(eq(users.email, email)).limit(1)
if (!admin || admin.role !== 'admin') { console.log('No admin with that email.'); process.exit(1) }
const { token } = await createSession(admin.id, 'catalogue-import')
const H = { Authorization: `Bearer ${token}`, 'X-Change-Reason': 'Starter catalogue for handover' }

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API + path, { ...init, headers: { ...H, ...(init.headers ?? {}) } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${path}: ${res.status} ${(body as { error?: string }).error ?? ''}`)
  return body as T
}
const json = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function upload(kind: 'product' | 'texture', file: Buffer, name: string): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(file)], { type: 'image/jpeg' }), name)
  return (await call<{ storageKey: string }>(`/api/assets/${kind}`, { method: 'POST', body: form })).storageKey
}

const RETEXTURE = process.argv.includes('--retexture')
const cat = await call<{ collections: { id: string; name: string }[]; products: { id: string; code: string; textureKey?: string | null }[] }>('/api/catalogue')
const collectionIds = new Map(cat.collections.map((c) => [c.name, c.id]))
const have = new Set(cat.products.map((p) => p.code))

let added = 0
for (const [asset, s] of Object.entries(SPEC)) {
  const dir = join(folder, asset)
  const colour = existsSync(dir) ? readdirSync(dir).find((f) => /_Color\.jpg$/i.test(f)) : undefined
  if (have.has(s.code)) {
    const existing = cat.products.find((p) => p.code === s.code)!
    if (RETEXTURE && colour) {
      const key = await upload('texture', readFileSync(join(dir, colour)), `${asset}-texture.jpg`)
      await call(`/api/assets/attach/products/${existing.id}/texture`, json('PUT', { storageKey: key }))
      if (existing.textureKey && existing.textureKey !== key) await assetsRepo.deleteAssetByKey(existing.textureKey)
      console.log(`  re-textured ${s.code}`)
    }
    continue
  }
  if (!colour) { console.log(`  not downloaded yet: ${asset}`); continue }
  let collectionId = collectionIds.get(s.collection)
  if (!collectionId) {
    const c = await call<{ id: string }>('/api/admin/collections', json('POST', { name: s.collection, story: STORIES[s.collection] ?? '' }))
    collectionId = c.id
    collectionIds.set(s.collection, c.id)
  }
  const img = readFileSync(join(dir, colour))
  const product = await call<{ id: string }>('/api/admin/products', json('POST', {
    name: s.name, code: s.code, collectionId, brand: '', category: s.category, pattern: 'random',
    type: s.type, finish: s.finish, colour: s.colour, size: s.size,
    thickness: s.type === 'Wood look' ? '10mm' : '9mm',
    description: `${s.finish} ${s.type.toLowerCase()} with real ${s.type === 'Wood look' ? 'grain' : 'veining and texture'}, ${s.size.replace('x', ' × ')} mm. Surface photograph: ambientCG ${asset} (CC0).`,
    status: 'published',
  }))
  /* The photo the app shows, and the seamless surface the AI lays. */
  const photo = await upload('product', img, `${asset}.jpg`)
  await call(`/api/assets/attach/products/${product.id}/image`, json('PUT', { storageKey: photo }))
  const texture = await upload('texture', img, `${asset}-texture.jpg`)
  await call(`/api/assets/attach/products/${product.id}/texture`, json('PUT', { storageKey: texture }))
  added++
  console.log(`  ${s.code} ${s.name} (${asset})`)
}
console.log(`Added ${added} tile(s).`)
process.exit(0)
