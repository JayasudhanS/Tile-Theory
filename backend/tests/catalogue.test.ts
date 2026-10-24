import { describe, it, expect } from 'vitest'
import { createProduct, updateProduct, ConflictError } from '../src/repo/admin.js'
import { deleteProductEverywhere } from '../src/repo/productCascade.js'
import { catalogueVersion } from '../src/repo/catalogue.js'
import { db } from '../src/db/client.js'
import { collections } from '../src/db/schema.js'

/*
  Catalogue integrity — the "one catalogue" rule (spec §14.1) as executable
  assertions rather than a comment.
*/

const base = async () => {
  const [collection] = await db.select().from(collections).limit(1)
  return {
    collectionId: collection.id,
    type: 'Porcelain', finish: 'Matt',
    colour: 'Grey', size: '600x600', thickness: '9mm',
  }
}

describe('product codes are unique', () => {
  it('refuses a second product with the same code', async () => {
    const b = await base()
    const code = `DUP-${Date.now()}`
    const first = await createProduct({ ...b, name: 'First', code })

    try {
      await expect(createProduct({ ...b, name: 'Second', code })).rejects.toThrow(ConflictError)
    } finally {
      await deleteProductEverywhere(first.id)
    }
  })

  it('refuses renaming one product onto another product’s code', async () => {
    const b = await base()
    const a = await createProduct({ ...b, name: 'A', code: `A-${Date.now()}` })
    const c = await createProduct({ ...b, name: 'C', code: `C-${Date.now()}` })

    try {
      await expect(updateProduct(c.id, { code: a.code })).rejects.toThrow(ConflictError)
    } finally {
      await deleteProductEverywhere(a.id)
      await deleteProductEverywhere(c.id)
    }
  })

  it('lets a product keep its own code when edited', async () => {
    const b = await base()
    const p = await createProduct({ ...b, name: 'Keeper', code: `K-${Date.now()}` })
    try {
      const updated = await updateProduct(p.id, { code: p.code, name: 'Renamed' })
      expect(updated?.name).toBe('Renamed')
    } finally {
      await deleteProductEverywhere(p.id)
    }
  })
})

describe('facet normalisation', () => {
  it('collapses the spellings that would fragment the filter rail', async () => {
    const b = await base()
    const p = await createProduct({
      ...b,
      name: 'Normalise me',
      code: `N-${Date.now()}`,
      finish: '  matt  ',
      size: '600 X 1200',
      thickness: ' 9MM ',
    })
    try {
      // "matt", " Matt " and "Matt" must not become three chips in iPanel.
      expect(p.finish).toBe('Matt')
      expect(p.size).toBe('600x1200')
      expect(p.thickness).toBe('9mm')
      expect(p.code).toBe(p.code.toUpperCase())
    } finally {
      await deleteProductEverywhere(p.id)
    }
  })
})

describe('new products default to draft', () => {
  it('does not put a half-entered tile on the client-facing wall', async () => {
    const b = await base()
    const p = await createProduct({ ...b, name: 'Half typed', code: `H-${Date.now()}` })
    try {
      expect(p.status).toBe('draft')
    } finally {
      await deleteProductEverywhere(p.id)
    }
  })
})

describe('catalogue fingerprint', () => {
  it('is stable when nothing changes', async () => {
    expect(await catalogueVersion()).toBe(await catalogueVersion())
  })

  it('changes when a product is added, and again when it is removed', async () => {
    const b = await base()
    const before = await catalogueVersion()

    const p = await createProduct({ ...b, name: 'Fingerprint', code: `F-${Date.now()}` })
    const withProduct = await catalogueVersion()
    expect(withProduct).not.toBe(before)

    await deleteProductEverywhere(p.id)
    expect(await catalogueVersion()).not.toBe(withProduct)
  })

  it('changes when a product is edited', async () => {
    const b = await base()
    const p = await createProduct({ ...b, name: 'Edit me', code: `E-${Date.now()}` })
    try {
      const before = await catalogueVersion()
      /*
        This is what makes cached PDFs safe. A PDF is keyed on this fingerprint,
        so correcting a typo in a finish must change the key — otherwise a
        client who reopens their link is served a document with the old,
        wrong specification.
      */
      await updateProduct(p.id, { finish: 'Polished' })
      expect(await catalogueVersion()).not.toBe(before)
    } finally {
      await deleteProductEverywhere(p.id)
    }
  })
})
