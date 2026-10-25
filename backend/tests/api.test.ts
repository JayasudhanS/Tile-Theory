import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app } from '../src/server.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  The HTTP contract the frontend is written against.

  These drive the real app object — same middleware order, same guards, same
  error handler — so a route that gets accidentally re-mounted, or a guard that
  gets "simplified" into the wrong position, fails here rather than in a showroom.

  The auth arrangement in particular has been got wrong twice. Both
  `app.use('/api', requireAuth, studioRouter)` and `studioRouter.use(requireAuth)`
  gate /api/health along with everything else, which stops the iPad booting.
  The health and catalogue cases below are what catch that.
*/

let token: string
let userId: string

beforeAll(async () => {
  const user = await createUser({
    email: `api-${Date.now()}@hybrid.test`,
    password: 'a-perfectly-reasonable-passphrase',
    name: 'API Test',
    role: 'admin',
  })
  userId = user.id
  token = (await createSession(user.id, 'vitest')).token
})

afterAll(async () => {
  if (userId) await deleteUser(userId)
})

const signedIn = () => ({ Authorization: `Bearer ${token}` })

describe('public endpoints — must work with NO credentials', () => {
  it('GET /api/health is open', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
  })
})

describe('the catalogue — needs a login', () => {
  it('refuses an anonymous caller', async () => {
    expect((await request(app).get('/api/catalogue')).status).toBe(401)
    expect((await request(app).get('/api/products/anything')).status).toBe(401)
  })

  it('GET /api/catalogue returns the catalogue to a signed-in caller', async () => {
    const res = await request(app).get('/api/catalogue').set(signedIn())
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body.products)).toBe(true)
    expect(res.body.products.length).toBeGreaterThan(0)
  })

  it('the catalogue never leaks drafts to the client-facing app', async () => {
    /*
      This has to CREATE a draft to mean anything. The seed publishes all 111
      products, so asserting "no drafts present" against seed data alone passes
      whether or not the filter works — a test that proves nothing.
    */
    const { createProduct } = await import('../src/repo/admin.js')
    const { deleteProductEverywhere } = await import('../src/repo/productCascade.js')
    const cache = await import('../src/repo/cache.js')

    const list = await request(app).get('/api/catalogue').set(signedIn())
    const collectionId = list.body.collections[0].id
    const publishedCount = list.body.products.length

    const draft = await createProduct({
      name: 'Vitest Draft Tile',
      code: `VITEST-${Date.now()}`,
      collectionId,
      type: 'Porcelain', finish: 'Matt',
      colour: 'Grey', size: '600x600', thickness: '9mm',
      status: 'draft',
    })
    await cache.refresh()

    try {
      const after = await request(app).get('/api/catalogue').set(signedIn())
      const ids = after.body.products.map((p: { id: string }) => p.id)
      expect(ids).not.toContain(draft.id)
      expect(after.body.products.length).toBe(publishedCount)

      // And publishing it makes it appear — proving the filter, not an accident.
      const { setProductStatus } = await import('../src/repo/admin.js')
      await setProductStatus(draft.id, 'published')
      await cache.refresh()

      const published = await request(app).get('/api/catalogue').set(signedIn())
      expect(published.body.products.map((p: { id: string }) => p.id)).toContain(draft.id)
    } finally {
      await deleteProductEverywhere(draft.id)
      await cache.refresh()
    }
  })

  it('GET /api/products/:id resolves a real product and 404s an invented one', async () => {
    const list = await request(app).get('/api/catalogue').set(signedIn())
    const id = list.body.products[0].id

    expect((await request(app).get(`/api/products/${id}`).set(signedIn())).status).toBe(200)
    expect((await request(app).get('/api/products/p-not-real').set(signedIn())).status).toBe(404)
  })
})

describe('studio endpoints — must refuse anonymous callers', () => {
  const guarded: [string, string][] = [
    ['get', '/api/designs'],
    ['post', '/api/designs'],
  ]

  for (const [method, path] of guarded) {
    it(`${method.toUpperCase()} ${path} is 401 without a token`, async () => {
      const res = await (request(app) as never as Record<string, (p: string) => request.Test>)[method](path)
      expect(res.status).toBe(401)
    })
  }

  it('accepts a valid bearer token', async () => {
    const res = await request(app).get('/api/designs').set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
  })

  it('rejects a forged token', async () => {
    const res = await request(app).get('/api/designs').set('Authorization', 'Bearer forged-token')
    expect(res.status).toBe(401)
  })
})

describe('admin endpoints', () => {
  it('refuse anonymous callers', async () => {
    expect((await request(app).get('/api/admin/products')).status).toBe(401)
    expect((await request(app).get('/api/admin/stats')).status).toBe(401)
  })
})

describe('error handling', () => {
  it('404s an unknown endpoint as JSON, not an HTML stack page', async () => {
    const res = await request(app).get('/api/no-such-thing')
    expect(res.status).toBe(404)
    expect(res.body.error).toBeTruthy()
  })

  it('rejects a malformed share bundle at creation, not at PDF time', async () => {
    const res = await request(app)
      .post('/api/share')
      .set('Authorization', `Bearer ${token}`)
      .send({ sections: [{ kind: 'product' }] })   // no productId
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)           // a 500 here is the old bug
  })

  it('refuses an empty share', async () => {
    const res = await request(app)
      .post('/api/share')
      .set('Authorization', `Bearer ${token}`)
      .send({ sections: [] })
    expect(res.status).toBe(400)
  })
})

describe('share round trip', () => {
  it('creates a share and serves the client phone page for it', async () => {
    const list = await request(app).get('/api/catalogue').set(signedIn())
    const productId = list.body.products[0].id

    const created = await request(app)
      .post('/api/share')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Vitest share', sections: [{ kind: 'product', productId }] })

    expect(created.status).toBeLessThan(300)
    const shareId = created.body.id ?? created.body.shareId
    expect(shareId).toBeTruthy()

    /* The client scans a QR code and lands here with no credentials at all —
       this must be reachable anonymously or the whole closing ritual fails. */
    const page = await request(app).get(`/s/${shareId}`)
    expect(page.status).toBe(200)
    expect(page.text).toContain('Tile Theory')
  })

  it('404s a share id that was never issued', async () => {
    expect((await request(app).get('/s/not-a-real-share')).status).toBe(404)
  })
})
