import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { db } from '../src/db/client.js'
import { users } from '../src/db/schema.js'
import { createSession } from '../src/auth/sessions.js'

/*
  npx tsx scripts/import-tile-images.ts <folder> <admin-email> [--wipe] [--dry]

  Adds real tile photographs to the catalogue, through the app's own admin API
  (so every picture takes the normal upload path: a 1600 px photo, plus the
  seamless texture the AI lays at true scale, and every change is logged).

  <folder> holds tiles.json — collections and tiles, each tile naming its image
  file relative to the folder. The server must be running.

    --wipe   FIRST removes every product in the portfolio and then the
             collections, using the same delete the Admin screen uses — which
             also removes the mockups, showroom rooms and boards made from
             those tiles. Take a backup first (npm run db:backup).
    --dry    says what would happen and changes nothing.

  Without --wipe, tiles whose code already exists are skipped, so it is safe to
  run again.
*/
const [folder, email] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const WIPE = process.argv.includes('--wipe')
const DRY = process.argv.includes('--dry')
if (!folder || !email) { console.log('Usage: tsx scripts/import-tile-images.ts <folder> <admin-email> [--wipe] [--dry]'); process.exit(1) }
const API = process.env.IMPORT_API ?? 'http://localhost:4000'

interface Manifest {
  collections: Record<string, string>
  tiles: { file: string; code: string; name: string; collection: string; type: string; finish: string; colour: string; size: string; category: string; pattern: 'endless' | 'random' | ''; thickness: string; source: string; faceShows?: 'single' | 'laid' }[]
}
const manifest = JSON.parse(readFileSync(join(folder, 'tiles.json'), 'utf8')) as Manifest

const [admin] = await db.select().from(users).where(eq(users.email, email)).limit(1)
if (!admin || admin.role !== 'admin') { console.log('No admin with that email.'); process.exit(1) }
const { token } = await createSession(admin.id, 'tile-image-import')
const H = { Authorization: `Bearer ${token}`, 'X-Change-Reason': encodeURIComponent('Replacing test data with real tile photographs') }

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API + path, { ...init, headers: { ...H, ...(init.headers ?? {}) } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${(body as { error?: string }).error ?? ''}`)
  return body as T
}
const json = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
async function upload(kind: 'product' | 'texture', file: Buffer, name: string): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(file)], { type: 'image/jpeg' }), name)
  return (await call<{ storageKey: string }>(`/api/assets/${kind}`, { method: 'POST', body: form })).storageKey
}

type Cat = { collections: { id: string; name: string }[]; products: { id: string; code: string }[] }
let cat = await call<Cat>('/api/catalogue')
const drafts = await call<{ id: string; code: string }[]>('/api/admin/products')

if (WIPE) {
  console.log(`wipe: ${drafts.length} product(s), then ${cat.collections.length} collection(s)${DRY ? ' (dry run)' : ''}`)
  if (!DRY) {
    let n = 0
    for (const p of drafts) {
      await call(`/api/admin/products/${p.id}`, { method: 'DELETE' })
      if (++n % 50 === 0) console.log(`  removed ${n}/${drafts.length}`)
    }
    cat = await call<Cat>('/api/catalogue')
    for (const c of cat.collections) await call(`/api/admin/collections/${c.id}`, { method: 'DELETE' })
    console.log(`  removed ${n} product(s) and ${cat.collections.length} collection(s)`)
    cat = await call<Cat>('/api/catalogue')
  }
}

const have = new Set((WIPE && !DRY ? [] : drafts).map((p) => p.code))
const collectionIds = new Map(cat.collections.map((c) => [c.name, c.id]))
let added = 0
for (const t of manifest.tiles) {
  if (have.has(t.code)) { console.log(`  skip ${t.code} (already there)`); continue }
  console.log(`  ${DRY ? 'would add' : 'adding'} ${t.code} ${t.name} · ${t.collection} · ${t.size} · ${t.source}`)
  if (DRY) continue
  let collectionId = collectionIds.get(t.collection)
  if (!collectionId) {
    const c = await call<{ id: string }>('/api/admin/collections', json('POST', { name: t.collection, story: manifest.collections[t.collection] ?? '' }))
    collectionId = c.id
    collectionIds.set(t.collection, c.id)
  }
  const img = readFileSync(join(folder, t.file))
  const product = await call<{ id: string }>('/api/admin/products', json('POST', {
    name: t.name, code: t.code, collectionId, brand: '', category: t.category, pattern: t.pattern,
    type: t.type, finish: t.finish, colour: t.colour, size: t.size, thickness: t.thickness,
    description: `${t.finish} ${t.type.toLowerCase()} tile, ${t.size.replace('x', ' × ')} mm — ${t.colour.toLowerCase()}. ` +
      `Surface photograph: ${t.source} (CC0). Size and finish are indicative.`,
    status: 'published',
    /* One tile, or several laid: how the AI lays it (see products.faceShows). */
    faceShows: t.faceShows ?? 'single',
  }))
  /* The photograph the app shows, and the surface the AI lays at true scale. */
  const photo = await upload('product', img, `${t.code}.jpg`)
  await call(`/api/assets/attach/products/${product.id}/image`, json('PUT', { storageKey: photo }))
  const texture = await upload('texture', img, `${t.code}-texture.jpg`)
  await call(`/api/assets/attach/products/${product.id}/texture`, json('PUT', { storageKey: texture }))
  added++
}
console.log(`Added ${added} tile(s).`)
process.exit(0)
