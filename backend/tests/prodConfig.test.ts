import { describe, it, expect } from 'vitest'
import express from 'express'
import request from 'supertest'
import cors from 'cors'
import { checkProductionConfig } from '../src/prodCheck.js'
import { corsAllowList, corsOptions, originOf, parseTrustProxy, securityHeaders } from '../src/security.js'
import { redactUrl } from '../src/http.js'

/*
  The rules that stop a production server starting on a configuration that
  would misbehave in front of a client, and the rules for who may call the API.
  All pure functions of their input, so every case is cheap to enumerate.
*/

describe('checkProductionConfig', () => {
  const good = { PUBLIC_URL: 'https://showroom.example.com', TRUST_PROXY: '1', STORAGE_DRIVER: 'r2', DATABASE_URL: 'libsql://x' }

  it('accepts a public https address', () => {
    expect(checkProductionConfig(good).fatal).toEqual([])
  })

  it('refuses to start with no PUBLIC_URL — the QR code would carry a LAN address', () => {
    const r = checkProductionConfig({})
    expect(r.fatal).toHaveLength(1)
    expect(r.fatal[0]).toMatch(/PUBLIC_URL is not set/)
  })

  it.each([
    ['http://localhost:4000', /cannot reach/],
    ['http://127.0.0.1:4000', /cannot reach/],
    ['https://localhost', /cannot reach/],
  ])('refuses %s: a client\'s phone cannot open it', (url, why) => {
    const r = checkProductionConfig({ ...good, PUBLIC_URL: url })
    expect(r.fatal.join(' ')).toMatch(why)
  })

  it.each(['http://192.168.1.20:4000', 'https://10.0.0.5', 'https://172.20.1.1'])(
    'refuses the private address %s unless a LAN-only showroom says so',
    (url) => {
      expect(checkProductionConfig({ ...good, PUBLIC_URL: url }).fatal.join(' ')).toMatch(/private network/)
      const lan = checkProductionConfig({ ...good, PUBLIC_URL: url.replace(/^http:/, 'https:'), ALLOW_INSECURE_HTTP: 'true' })
      expect(lan.fatal).toEqual([])
    },
  )

  it('refuses plain http on a public host, unless told it is a LAN showroom', () => {
    const r = checkProductionConfig({ ...good, PUBLIC_URL: 'http://showroom.example.com' })
    expect(r.fatal.join(' ')).toMatch(/plain http/)
    expect(checkProductionConfig({ ...good, PUBLIC_URL: 'http://showroom.example.com', ALLOW_INSECURE_HTTP: '1' }).fatal).toEqual([])
  })

  it('never lets ALLOW_INSECURE_HTTP excuse localhost', () => {
    const r = checkProductionConfig({ ...good, PUBLIC_URL: 'http://localhost:4000', ALLOW_INSECURE_HTTP: 'true' })
    expect(r.fatal.join(' ')).toMatch(/cannot reach/)
  })

  it('refuses something that is not a URL', () => {
    expect(checkProductionConfig({ ...good, PUBLIC_URL: 'showroom' }).fatal.join(' ')).toMatch(/not a valid/)
    expect(checkProductionConfig({ ...good, PUBLIC_URL: 'ftp://showroom.example.com' }).fatal.join(' ')).toMatch(/not a valid/)
  })

  it('warns — without refusing — about choices that are legitimate on one machine', () => {
    const r = checkProductionConfig({ PUBLIC_URL: 'https://showroom.example.com' })
    expect(r.fatal).toEqual([])
    const all = r.warnings.join('\n')
    expect(all).toMatch(/STORAGE_DRIVER is "local"/)
    expect(all).toMatch(/DATABASE_URL is not set/)
    expect(all).toMatch(/TRUST_PROXY is not set/)
    expect(all).toMatch(/No email provider/)
    expect(all).toMatch(/No image-generation key/)
  })

  it('is quiet when everything is set', () => {
    const r = checkProductionConfig({ ...good, RESEND_API_KEY: 're_x', OPENAI_API_KEY: 'sk-x' })
    expect(r.warnings).toEqual([])
  })
})

describe('corsAllowList', () => {
  const base = { isProd: true, appUrl: 'https://app.example.com/', publicUrl: 'https://api.example.com' }

  it('is open in development, where the app is opened from a tablet on the LAN', () => {
    expect(corsAllowList({ ...base, isProd: false })).toBe('*')
  })

  it('answers only the app and the public origin in production', () => {
    expect(corsAllowList(base)).toEqual(['https://app.example.com', 'https://api.example.com'])
  })

  it('collapses to one origin when the app and the API share one', () => {
    expect(corsAllowList({ ...base, appUrl: 'https://x.example.com', publicUrl: 'https://x.example.com/api' }))
      .toEqual(['https://x.example.com'])
  })

  it('lets CORS_ORIGINS replace the list, ignoring entries that are not URLs', () => {
    expect(corsAllowList({ ...base, corsOrigins: 'https://a.example.com/path, nonsense, https://b.example.com' }))
      .toEqual(['https://a.example.com', 'https://b.example.com'])
  })

  it('lets CORS_ORIGINS apply in development too', () => {
    expect(corsAllowList({ ...base, isProd: false, corsOrigins: 'https://a.example.com' })).toEqual(['https://a.example.com'])
  })
})

describe('corsOptions, through a real request', () => {
  const appWith = (allow: string[] | '*') => {
    const a = express()
    a.use(cors(corsOptions(allow)))
    a.get('/x', (_req, res) => res.json({ ok: true }))
    return a
  }

  it('echoes an allowed origin', async () => {
    const res = await request(appWith(['https://app.example.com'])).get('/x').set('Origin', 'https://app.example.com')
    expect(res.headers['access-control-allow-origin']).toBe('https://app.example.com')
  })

  it('gives another site nothing to read with', async () => {
    const res = await request(appWith(['https://app.example.com'])).get('/x').set('Origin', 'https://evil.example.com')
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('lets a caller with no Origin (a monitor, curl) through', async () => {
    const res = await request(appWith(['https://app.example.com'])).get('/x')
    expect(res.status).toBe(200)
  })

  it('answers any origin in development', async () => {
    const res = await request(appWith('*')).get('/x').set('Origin', 'http://192.168.1.20:5173')
    expect(res.headers['access-control-allow-origin']).toBe('*')
  })
})

describe('securityHeaders', () => {
  const appWith = (hsts: boolean) => {
    const a = express()
    a.use(securityHeaders({ hsts }))
    a.get('/x', (_req, res) => res.send('x'))
    return a
  }

  it('sends HSTS only when the deployment is https', async () => {
    expect((await request(appWith(true)).get('/x')).headers['strict-transport-security']).toMatch(/max-age=\d+/)
    expect((await request(appWith(false)).get('/x')).headers['strict-transport-security']).toBeUndefined()
  })
})

describe('parseTrustProxy', () => {
  it.each([
    [undefined, false], ['', false], ['0', false], ['false', false], ['off', false],
    ['1', 1], ['2', 2], ['true', true], ['loopback', 'loopback'], ['10.0.0.0/8', '10.0.0.0/8'],
  ])('%j → %j', (raw, expected) => {
    expect(parseTrustProxy(raw as string | undefined)).toBe(expected)
  })
})

describe('originOf', () => {
  it('reduces a URL to its origin, and refuses what is not http(s)', () => {
    expect(originOf('https://a.example.com:8443/x?y=1')).toBe('https://a.example.com:8443')
    expect(originOf('javascript:alert(1)')).toBeNull()
    expect(originOf('')).toBeNull()
    expect(originOf(undefined)).toBeNull()
  })
})

describe('redactUrl — what reaches the log', () => {
  it('hides credentials in a query string and keeps the rest', () => {
    expect(redactUrl('/api/x?token=abc123&page=2')).toBe('/api/x?token=[redacted]&page=2')
    expect(redactUrl('/api/x?page=2&password=hunter2')).toBe('/api/x?page=2&password=[redacted]')
    expect(redactUrl('/api/x?API_KEY=sk-live')).toBe('/api/x?API_KEY=[redacted]')
    expect(redactUrl('/api/products?q=marble&sort=name')).toBe('/api/products?q=marble&sort=name')
  })
})
