import { describe, it, expect, beforeAll } from 'vitest'
import { db } from '../src/db/client.js'
import { catalogueProducts, catalogues, products } from '../src/db/schema.js'
import { setCatalogueProducts } from '../src/repo/admin.js'
import { eq, sql } from 'drizzle-orm'

/*
  Regression cover for a real data-loss bug.

  setCatalogueProducts replaces a whole membership set: it deletes every row for
  the catalogue, then inserts the new ones. Written as two separate awaits, a
  rejected insert left the delete already committed — a catalogue of 21 products
  became a catalogue of NONE, and the caller saw only a 500.

  The insert rejects for a completely ordinary reason: one unrecognised product
  id fails the foreign key. That is precisely what a bulk import with a typo
  produces, which is the exact job this codebase is about to be given.

  These tests fail against the two-await version and pass against the batched one.
*/

let catalogueId: string
let realProductIds: string[]

const countFor = async (id: string) => {
  const [row] = await db.select({ n: sql<number>`count(*)` })
    .from(catalogueProducts).where(eq(catalogueProducts.catalogueId, id))
  return Number(row.n)
}

beforeAll(async () => {
  const [cat] = await db.select().from(catalogues).limit(1)
  catalogueId = cat.id
  const rows = await db.select({ id: products.id }).from(products).limit(5)
  realProductIds = rows.map((r) => r.id)
})

describe('membership replacement is atomic', () => {
  it('keeps the previous set when one product id does not exist', async () => {
    await setCatalogueProducts(catalogueId, realProductIds)
    const before = await countFor(catalogueId)
    expect(before).toBe(realProductIds.length)

    await expect(
      setCatalogueProducts(catalogueId, [...realProductIds, 'p-does-not-exist']),
    ).rejects.toThrow()

    // The whole point: a failed write must not empty the catalogue.
    expect(await countFor(catalogueId)).toBe(before)
  })

  it('names the unknown ids rather than failing opaquely', async () => {
    /*
      The foreign key alone would protect the data but surface as a 500, leaving
      an operator to guess which of two thousand imported rows was wrong. The
      error has to say which.
    */
    await setCatalogueProducts(catalogueId, realProductIds)
    const error = await setCatalogueProducts(catalogueId, [...realProductIds, 'p-typo-one', 'p-typo-two'])
      .catch((e: Error) => e)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('p-typo-one')
    expect((error as Error).message).toContain('p-typo-two')
    expect((error as Error).message).toContain('Nothing was changed')
    expect(await countFor(catalogueId)).toBe(realProductIds.length)
  })

  it('still applies a valid replacement', async () => {
    await setCatalogueProducts(catalogueId, realProductIds.slice(0, 3))
    expect(await countFor(catalogueId)).toBe(3)
  })

  it('clears the set when given an empty list', async () => {
    await setCatalogueProducts(catalogueId, [])
    expect(await countFor(catalogueId)).toBe(0)
  })

  it('de-duplicates repeated ids rather than failing on the primary key', async () => {
    const dupes = [realProductIds[0], realProductIds[0], realProductIds[1]]
    await setCatalogueProducts(catalogueId, dupes)
    expect(await countFor(catalogueId)).toBe(2)
  })

  it('preserves the given order as position', async () => {
    const ordered = realProductIds.slice(0, 4)
    await setCatalogueProducts(catalogueId, ordered)
    const rows = await db.select({ productId: catalogueProducts.productId, position: catalogueProducts.position })
      .from(catalogueProducts).where(eq(catalogueProducts.catalogueId, catalogueId))
      .orderBy(catalogueProducts.position)
    expect(rows.map((r) => r.productId)).toEqual(ordered)
  })
})
