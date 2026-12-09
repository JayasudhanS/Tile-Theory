import { db } from '../../src/db/client.js'
import {
  collections, products, catalogues, catalogueProducts,
  videos, videoProducts, rooms, designs,
  favourites,
} from '../../src/db/schema.js'
import { sql } from 'drizzle-orm'

// The original generators become one-time seed data. After this runs, the
// DATABASE is the source of truth and these files are only a starting point.
import {
  collections as seedCollections,
  products as seedProducts,
  catalogues as seedCatalogues,
  videos as seedVideos,
} from './catalogue.js'
import { rooms as seedRooms } from './rooms.js'
import { seededMoodboards } from './boards.js'

/*
  Seeds an empty database from the bundled sample catalogue.

  Idempotent: it clears and re-inserts, so running it twice is safe. It refuses
  to run against a database that already holds owner-created work, because
  wiping a showroom's moodboards would be unforgivable — pass --force to
  override deliberately.
*/

const now = () => new Date().toISOString()
const FORCE = process.argv.includes('--force')

async function seed() {
  /*
    Seeding deletes products, and the foreign keys cascade — so favourites
    are destroyed too, even though nothing here
    touches those tables directly. The guard has to count everything the owner
    could lose, not just the designs it can see.
  */
  const [designCount] = await db.select({ n: sql<number>`count(*)` })
    .from(designs).where(sql`origin = 'owner'`)
  const [favCount] = await db.select({ n: sql<number>`count(*)` }).from(favourites)

  const atRisk = {
    designs: designCount?.n ?? 0,
    favourites: favCount?.n ?? 0,
  }
  const total = atRisk.designs + atRisk.favourites

  if (total > 0 && !FORCE) {
    console.error(
      'Refusing to seed — this database holds work that seeding would destroy:\n' +
      `  ${atRisk.designs} owner design(s)\n` +
      `  ${atRisk.favourites} favourite(s)        (cascade from products)\n` +
      'Re-run with --force only if you intend to lose all of it.',
    )
    process.exit(1)
  }

  console.log('Seeding the Tile Theory sample catalogue…')

  /* Clear in dependency order. */
  await db.delete(videoProducts)
  await db.delete(catalogueProducts)
  await db.delete(videos)
  await db.delete(catalogues)
  await db.delete(rooms)
  await db.delete(products)
  await db.delete(collections)
  await db.delete(designs).where(sql`origin = 'seed'`)

  const ts = now()

  /* ---- collections ---- */
  await db.insert(collections).values(
    seedCollections.map((c, i) => ({
      id: c.id, name: c.name, story: c.story, sizes: c.sizes,
      sortOrder: i, createdAt: ts, updatedAt: ts,
    })),
  )

  /* ---- products ---- */
  await insertChunked(seedProducts.map((p, i) => ({
    id: p.id, name: p.name, code: p.code, collectionId: p.collectionId,
    /*
      The seed's `surface` vocabulary — Matt, Polished, Satin, Structured — IS
      the finish a showroom says out loud, so it becomes the finish now that
      the two fields are one. The old `finish` values (Natural, Honed,
      Lappato) describe the same thing one step finer, and keeping both is
      what made the pair impossible to fill in.
    */
    type: p.type, finish: p.surface, colour: p.colour,
    /* Seeded tiles are made in the one format they describe; a real catalogue
       lists the rest in the admin. */
    size: p.size, sizes: [p.size], thickness: p.thickness, description: p.description,
    variantGroup: p.variantGroup ?? null,
    status: (p.status ?? 'published') as 'published' | 'draft',
    imageKey: null, textureKey: null, applicationKey: null,
    price: p.price ?? null, priceUnit: (p.priceUnit ?? 'panel') as 'panel' | 'sqft' | 'sqm',
    sortOrder: i, createdAt: ts, updatedAt: ts,
  })), (rows) => db.insert(products).values(rows))

  /* ---- TTMockup mockups (their pictures are uploaded in the admin) ---- */
  await db.insert(rooms).values(
    seedRooms.map((r, i) => ({
      id: r.id, name: r.name, category: r.category, description: r.description,
      renderKey: null, panoKey: null, sortOrder: i, createdAt: ts, updatedAt: ts,
    })),
  )

  /* ---- catalogues + join ---- */
  await db.insert(catalogues).values(
    seedCatalogues.map((c, i) => ({
      id: c.id, title: c.title, kind: c.kind as 'collection' | 'full',
      collectionId: c.collectionId ?? null, fileKey: null,
      sortOrder: i, createdAt: ts, updatedAt: ts,
    })),
  )
  await insertChunked(
    seedCatalogues.flatMap((c) =>
      c.productIds.map((pid, i) => ({ catalogueId: c.id, productId: pid, position: i })),
    ),
    (rows) => db.insert(catalogueProducts).values(rows),
  )

  /* ---- videos + join ---- */
  await db.insert(videos).values(
    seedVideos.map((v, i) => ({
      id: v.id, title: v.title, durationLabel: v.durationLabel,
      fileKey: v.file, collectionId: v.collectionId ?? null,
      sortOrder: i, createdAt: ts, updatedAt: ts,
    })),
  )
  await db.insert(videoProducts).values(
    seedVideos.flatMap((v) =>
      v.productIds.map((pid, i) => ({ videoId: v.id, productId: pid, position: i })),
    ),
  )

  /* ---- seeded moodboards (marked as seed so owner work is never confused with them) ---- */
  await db.insert(designs).values(
    seededMoodboards.map((b) => ({
      id: b.id, kind: 'moodboard' as const, name: b.name,
      items: b.items ?? [], origin: 'seed' as const,
      clientName: null, projectName: null,
      createdAt: ts, updatedAt: ts,
    })),
  )

  const counts = {
    collections: seedCollections.length,
    products: seedProducts.length,
    catalogues: seedCatalogues.length,
    videos: seedVideos.length,
    mockups: seedRooms.length,
    moodboards: seededMoodboards.length,
  }
  console.log('Seeded:', counts)
}

/* SQLite has a variable limit per statement; chunk the big inserts. */
async function insertChunked<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = 200) {
  for (let i = 0; i < rows.length; i += size) {
    await insert(rows.slice(i, i + size))
  }
}

seed()
  .then(() => process.exit(0))
  .catch((err) => { console.error(err); process.exit(1) })
