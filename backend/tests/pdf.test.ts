import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createBundle, getBundle } from '../src/repo/shares.js'
import { renderSharePdf } from '../src/pdf/generate.js'
import { keyFor } from '../src/pdf/cache.js'
import { db } from '../src/db/client.js'
import { products, collections, catalogues, rooms } from '../src/db/schema.js'
import { createProduct, updateProduct } from '../src/repo/admin.js'
import { deleteProductEverywhere } from '../src/repo/productCascade.js'

/*
  The PDF is the deliverable. Spec §14.5: every session ends in one.

  A failure here is the worst kind this system has — it happens on the CLIENT'S
  phone, after they have scanned the QR code and left the showroom, where
  nobody can fix it. So these tests render real documents from real catalogue
  rows rather than trusting that the route returns 200.
*/

const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString() === '%PDF-'

describe('PDF rendering', () => {
  it('renders a product share as a real PDF', async () => {
    const [product] = await db.select().from(products).limit(1)
    const bundle = await createBundle({
      title: 'Product test',
      sections: [{ kind: 'product', productId: product.id }],
    })
    const full = await getBundle(bundle.id)
    const buf = await renderSharePdf(full, 'http://localhost:4000/s/test')

    expect(isPdf(buf)).toBe(true)
    expect(buf.length).toBeGreaterThan(1000)
  })

  it('renders every section kind without throwing', async () => {
    const [product] = await db.select().from(products).limit(1)
    const [collection] = await db.select().from(collections).limit(1)
    const [catalogue] = await db.select().from(catalogues).limit(1)
    const [room] = await db.select().from(rooms).limit(1)

    const sections = [
      { kind: 'product', productId: product.id },
      { kind: 'collection', collectionId: collection.id },
      { kind: 'catalogue', catalogueId: catalogue.id },
      { kind: 'room', roomId: room.id },
      { kind: 'design', design: { kind: 'moodboard', name: 'Board', items: [] } },
    ]

    /* One at a time, so a failure names the kind that broke. */
    for (const section of sections) {
      const bundle = await createBundle({ title: `Test ${section.kind}`, sections: [section] })
      const full = await getBundle(bundle.id)
      const buf = await renderSharePdf(full, 'http://localhost:4000/s/test')
      expect(isPdf(buf), `${section.kind} did not render`).toBe(true)
    }
  })

  it('renders a mixed bundle — the realistic case', async () => {
    const [product] = await db.select().from(products).limit(1)
    const [collection] = await db.select().from(collections).limit(1)
    const bundle = await createBundle({
      title: 'A client visit',
      clientName: 'A. Client',
      projectName: 'Kitchen',
      sections: [
        { kind: 'product', productId: product.id },
        { kind: 'collection', collectionId: collection.id },
      ],
    })
    const full = await getBundle(bundle.id)
    const buf = await renderSharePdf(full, 'http://localhost:4000/s/test')
    expect(isPdf(buf)).toBe(true)
  })

  it('survives a section whose product no longer exists', async () => {
    /*
      Designs and share bundles hold product ids in JSON with no foreign key, so
      a forced delete leaves them dangling. An old PDF should lose a tile, not
      fail to open — degradation, never a broken document on a client's phone.
    */
    const bundle = await createBundle({
      title: 'Dangling reference',
      sections: [{ kind: 'product', productId: 'p-deleted-long-ago' }],
    })
    const full = await getBundle(bundle.id)
    const buf = await renderSharePdf(full, 'http://localhost:4000/s/test')
    expect(isPdf(buf)).toBe(true)
  })
})

describe('PDF cache keys', () => {
  it('gives the same identity the same key', async () => {
    const identity = { kind: 'share', id: 'abc', title: 'T' }
    expect(await keyFor(identity)).toBe(await keyFor(identity))
  })

  it('gives different identities different keys', async () => {
    expect(await keyFor({ kind: 'share', id: 'a' })).not.toBe(await keyFor({ kind: 'share', id: 'b' }))
  })

  it('CHANGES when the catalogue changes, so a corrected spec is never served stale', async () => {
    const [collection] = await db.select().from(collections).limit(1)
    const identity = { kind: 'share', id: 'stable-id', title: 'Unchanged' }
    const before = await keyFor(identity)

    const p = await createProduct({
      name: 'Cache buster', code: `CB-${Date.now()}`,
      collectionId: collection.id,
      type: 'Porcelain', finish: 'Matt',
      colour: 'Grey', size: '600x600', thickness: '9mm',
    })
    try {
      await updateProduct(p.id, { finish: 'Polished' })
      // Same bundle, different catalogue → must not reuse the cached document.
      expect(await keyFor(identity)).not.toBe(before)
    } finally {
      await deleteProductEverywhere(p.id)
    }
  })
})

describe('PDF over HTTP', () => {
  it('serves a PDF to an anonymous client, as a scanned QR code must', async () => {
    const [product] = await db.select().from(products).limit(1)
    const bundle = await createBundle({
      title: 'HTTP test',
      sections: [{ kind: 'product', productId: product.id }],
    })

    const res = await request(app).get(`/s/${bundle.id}/pdf`).buffer().parse((r, cb) => {
      const chunks: Buffer[] = []
      r.on('data', (c: Buffer) => chunks.push(c))
      r.on('end', () => cb(null, Buffer.concat(chunks)))
    })

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('pdf')
    expect(isPdf(res.body)).toBe(true)
  })
})
