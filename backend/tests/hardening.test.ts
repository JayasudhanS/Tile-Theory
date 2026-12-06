import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import sharp from 'sharp'
import { app } from '../src/server.js'
import { adminRouter } from '../src/routes/admin.js'
import { assetsRouter } from '../src/routes/assets.js'
import { studioRouter } from '../src/routes/studio.js'
import { rendersRouter } from '../src/routes/renders.js'
import { showroomRouter } from '../src/routes/showroom.js'
import { createUser, deleteUser } from '../src/auth/users.js'
import { createSession } from '../src/auth/sessions.js'

/*
  What the server promises at its edge, tested through the real routing table:

    · every response carries the security headers, and Express does not
      announce itself;
    · a malformed or oversized body is the CALLER's fault (400/413), never a 500;
    · the public health check says only "up", while an Admin sees detail;
    · who may call what — every route in the admin and asset routers refuses an
      anonymous caller (401) and a Sales person (403), and every route in the
      studio, renders and showroom routers refuses an anonymous caller. The
      route lists are read from the routers themselves, so a route added next
      month is covered without anyone remembering to add it here;
    · uploads: only real images, only the accepted formats, and a hostile
      filename cannot influence where anything is stored;
    · share links are unguessable, and the public share routes are rate limited.
*/

const PASSWORD = 'a-perfectly-reasonable-passphrase'
let adminToken = ''
let ownerToken = ''
const users: string[] = []
const uploaded: string[] = []

const as = (token: string) => ({ Authorization: `Bearer ${token}` })
const adminHeaders = () => ({ ...as(adminToken), 'X-Change-Reason': 'hardening test cleanup' })

beforeAll(async () => {
  for (const role of ['admin', 'owner'] as const) {
    const u = await createUser({
      email: `hardening-${role}-${Date.now()}@hybrid.test`, password: PASSWORD, name: `Hardening ${role}`, role,
    })
    users.push(u.id)
    const { token } = await createSession(u.id, 'vitest')
    if (role === 'admin') adminToken = token
    else ownerToken = token
  }
})

afterAll(async () => {
  for (const id of uploaded) {
    await request(app).delete(`/api/assets/${id}`).set(adminHeaders()).catch(() => {})
  }
  for (const id of users) await deleteUser(id).catch(() => {})
})

/* ------------------------------------------------------------------ headers */

describe('response headers', () => {
  it('sets the security headers and does not announce Express', async () => {
    const res = await request(app).get('/api/health')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN')
    expect(res.headers['x-powered-by']).toBeUndefined()
  })

  it('tells caches never to keep a sign-in response', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@hybrid.test', password: 'wrong-password-here' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.headers['cache-control']).toBe('no-store')
  })
})

/* ---------------------------------------------------------- bad requests */

describe('malformed requests are the caller\'s fault, not the server\'s', () => {
  it('answers a broken JSON body with 400 and says why', async () => {
    const res = await request(app).post('/api/auth/login')
      .set('Content-Type', 'application/json').send('{"email": "a@b.c", ')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/not valid JSON/i)
  })

  it('answers an oversized body with 413', async () => {
    const big = JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(3 * 1024 * 1024) })
    const res = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send(big)
    expect(res.status).toBe(413)
    expect(res.body.error).toMatch(/too large/i)
  })

  it('answers an unknown endpoint with a JSON 404', async () => {
    const res = await request(app).get('/api/no-such-thing')
    expect(res.status).toBe(404)
    expect(res.body.error).toBeTruthy()
  })

  it('never puts a stack trace or a file path in an error', async () => {
    const res = await request(app).post('/api/auth/login')
      .set('Content-Type', 'application/json').send('{broken')
    expect(JSON.stringify(res.body)).not.toMatch(/\bat\s+\S+\s+\(|node_modules|\.ts:\d+/)
  })
})

/* ---------------------------------------------------------------- health */

describe('GET /api/health', () => {
  it('tells an anonymous caller only that the server is up', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
  })

  it('tells an administrator what is in it', async () => {
    const res = await request(app).get('/api/health').set(as(adminToken))
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(typeof res.body.auth.accounts).toBe('number')
    expect(res.body.catalogue.products).toBeGreaterThan(0)
  })

  it('does not widen what a Sales person sees', async () => {
    const res = await request(app).get('/api/health').set(as(ownerToken))
    expect(res.body).toEqual({ ok: true })
  })
})

/* ------------------------------------------------- who may call what */

interface RouteRef { method: string; path: string }

/** Every route a router defines, with its parameters filled in with a dummy. */
function routesOf(router: unknown, base: string): RouteRef[] {
  const stack = (router as { stack: { route?: { path: unknown; methods: Record<string, boolean> } }[] }).stack
  const out: RouteRef[] = []
  for (const layer of stack) {
    const r = layer.route
    if (!r || typeof r.path !== 'string') continue
    for (const method of Object.keys(r.methods)) {
      out.push({ method, path: base + r.path.replace(/:[A-Za-z]+(\([^)]*\))?\??/g, 'x') })
    }
  }
  return out
}

const call = (r: RouteRef, headers: Record<string, string> = {}) => {
  const t = request(app) as unknown as Record<string, (p: string) => request.Test>
  return t[r.method]!(r.path).set(headers).send({})
}

describe('admin-only routes refuse everyone but an administrator', () => {
  const adminOnly = [
    ...routesOf(adminRouter, '/api/admin'),
    ...routesOf(assetsRouter, '/api/assets'),
    /* The administrator-only part of the accounts router. */
    { method: 'get', path: '/api/auth/users' },
    { method: 'post', path: '/api/auth/users' },
    { method: 'patch', path: '/api/auth/users/x' },
    { method: 'delete', path: '/api/auth/users/x' },
    { method: 'post', path: '/api/auth/users/x/revoke-sessions' },
    { method: 'get', path: '/api/auth/all-sessions' },
    { method: 'delete', path: '/api/auth/all-sessions/x' },
    { method: 'get', path: '/api/auth/stats' },
  ]

  it('is actually looking at a meaningful number of routes', () => {
    /* If the router shape ever changes so routesOf finds nothing, the checks
       below would pass for the wrong reason. */
    expect(adminOnly.length).toBeGreaterThan(40)
  })

  it.each(adminOnly.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s → 401 with no sign-in, 403 for a Sales person',
    async (_label, r) => {
      expect((await call(r)).status).toBe(401)
      expect((await call(r, as(ownerToken))).status).toBe(403)
    },
  )
})

describe('the showroom\'s own work refuses an anonymous caller', () => {
  const needsLogin = [
    ...routesOf(studioRouter, '/api'),
    ...routesOf(rendersRouter, '/api'),
    ...routesOf(showroomRouter, '/api'),
    { method: 'post', path: '/api/share' },
    { method: 'get', path: '/api/shares' },
    { method: 'post', path: '/api/shares/x/revoke' },
    { method: 'get', path: '/api/catalogue' },
    { method: 'get', path: '/api/products/x' },
    { method: 'get', path: '/api/auth/me' },
    { method: 'get', path: '/api/auth/sessions' },
    { method: 'post', path: '/api/auth/change-password' },
  ]

  it('is actually looking at a meaningful number of routes', () => {
    expect(needsLogin.length).toBeGreaterThan(25)
  })

  it.each(needsLogin.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s → 401 with no sign-in',
    async (_label, r) => {
      expect((await call(r)).status).toBe(401)
    },
  )
})

/* ------------------------------------------- public token redemption */

describe('the public link-redemption routes', () => {
  it('say a made-up token is not valid, without an error', async () => {
    const res = await request(app).get('/api/auth/reset/' + 'x'.repeat(43))
    expect(res.status).toBe(200)
    expect(res.body.valid).toBe(false)
  })

  it('refuse to set a password with a made-up token', async () => {
    const res = await request(app).post('/api/auth/reset-password')
      .send({ token: 'y'.repeat(43), password: 'a-perfectly-reasonable-passphrase' })
    expect(res.status).toBe(400)
  })

  it('are rate limited per visitor', async () => {
    let limited = false
    for (let i = 0; i < 40 && !limited; i++) {
      limited = (await request(app).get('/api/auth/reset/' + 'z'.repeat(43))).status === 429
    }
    expect(limited).toBe(true)
  })
})

/* ---------------------------------------------------------------- uploads */

describe('uploads', () => {
  const upload = (buf: Buffer, filename: string) =>
    request(app).post('/api/assets/product').set(as(adminToken)).attach('file', buf, filename)

  it('rejects a file that is not an image, whatever it is called', async () => {
    const res = await upload(Buffer.from('this is plain text, not a picture'), 'tile.png')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/not an image/i)
  })

  it('rejects an SVG — a document that can carry script — even named .jpg', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script><rect width="40" height="40"/></svg>')
    const res = await upload(svg, 'innocent.jpg')
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/unsupported image format/i)
  })

  it('stores a real image under a key of the server\'s own making, whatever the filename says', async () => {
    const jpeg = await sharp({ create: { width: 1600, height: 1600, channels: 3, background: '#8a7d6a' } }).jpeg().toBuffer()
    const res = await upload(jpeg, '../../../etc/passwd.jpg')
    expect(res.status).toBe(201)
    uploaded.push(res.body.id)
    expect(res.body.storageKey).toMatch(/^product\/\d{4}-\d{2}\/[0-9a-f]+$/)
    expect(res.body.storageKey).not.toContain('..')

    /* …and it is served from that key, as an image, to anyone. */
    const file = await request(app).get(`/assets/${res.body.storageKey}/card`).query({ proxy: 1 })
    expect(file.status).toBe(200)
    expect(file.headers['content-type']).toBe('image/webp')
  })

  it('will not serve a path that tries to climb out of the asset store', async () => {
    for (const url of [
      '/assets/product/..%2F..%2F..%2Fsecret/x/card',
      '/assets/product/2026-10/..%2F..%2F..%2F..%2F.env/card',
      '/assets/product/%2e%2e/%2e%2e/card',
      '/assets/product/2026-10/a.b/card',
    ]) {
      const res = await request(app).get(url)
      expect([400, 404], `${url} → ${res.status}`).toContain(res.status)
    }
  })
})

/* ------------------------------------------------------------ share links */

describe('share links', () => {
  it('are unguessable: 12 random letters, never repeated', async () => {
    const list = await request(app).get('/api/catalogue').set(as(adminToken))
    const productId = list.body.products[0].id
    const ids = new Set<string>()
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post('/api/share').set(as(adminToken))
        .send({ title: `Hardening ${i}`, sections: [{ kind: 'product', productId }] })
      expect(res.status).toBeLessThan(300)
      expect(res.body.id).toMatch(/^[a-z]{12}$/)
      expect(res.body.url).toContain(`/s/${res.body.id}`)
      ids.add(res.body.id)
    }
    expect(ids.size).toBe(5)
  })

  it('open to a client with no sign-in, and say who they are from', async () => {
    const list = await request(app).get('/api/catalogue').set(as(adminToken))
    const created = await request(app).post('/api/share').set(as(adminToken))
      .send({ sections: [{ kind: 'product', productId: list.body.products[0].id }] })
    const page = await request(app).get(`/s/${created.body.id}`)
    expect(page.status).toBe(200)
    expect(page.text).toContain('Tile Theory')
    expect(page.text).not.toContain('HYBRID')
    const pdf = await request(app).get(`/s/${created.body.id}/pdf`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect(pdf.status).toBe(200)
    expect(pdf.headers['content-type']).toContain('application/pdf')
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
    /* Opens in the phone's viewer rather than vanishing into Downloads. */
    expect(pdf.headers['content-disposition']).toMatch(/^inline;/)
  })

  it('show a client a tile by its code — its name appears nowhere on the page', async () => {
    const list = await request(app).get('/api/catalogue').set(as(adminToken))
    const product = list.body.products[0]
    const created = await request(app).post('/api/share').set(as(adminToken))
      .send({ sections: [{ kind: 'product', productId: product.id }] })
    const page = await request(app).get(`/s/${created.body.id}`)
    expect(page.status).toBe(200)
    expect(page.text).toContain(product.code)
    expect(page.text).not.toContain(product.name)
  })

  it('show a client\'s page with whatever was typed into it as plain text, never as markup', async () => {
    const list = await request(app).get('/api/catalogue').set(as(adminToken))
    const hostile = '<script>window.__pwned=1</script><img src=x onerror=alert(1)>"\'>'
    const created = await request(app).post('/api/share').set(as(adminToken)).send({
      title: hostile, subtitle: hostile, clientName: hostile, projectName: hostile,
      sections: [{ kind: 'product', productId: list.body.products[0].id }],
    })
    expect(created.status).toBeLessThan(300)
    const page = await request(app).get(`/s/${created.body.id}`)
    expect(page.status).toBe(200)
    expect(page.text).not.toContain('<script>window.__pwned')
    expect(page.text).not.toMatch(/<img src=x onerror/)
    expect(page.text).toContain('&lt;script&gt;')
  })

  /* Last in the file: it uses up this visitor's allowance. */
  it('are rate limited per visitor, with a Retry-After', async () => {
    let limited: request.Response | null = null
    for (let i = 0; i < 300 && !limited; i++) {
      const res = await request(app).get('/s/does-not-exist')
      if (res.status === 429) limited = res
    }
    expect(limited, 'expected a 429 within 300 requests').not.toBeNull()
    expect(Number(limited!.headers['retry-after'])).toBeGreaterThan(0)
  })
})
