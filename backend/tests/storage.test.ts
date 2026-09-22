import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Readable } from 'node:stream'
import { R2Storage } from '../src/storage/r2.js'
import { LocalStorage } from '../src/storage/local.js'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

/*
  The R2 driver, exercised without credentials.

  No bucket exists yet, so these tests intercept the S3 client's send() and
  assert on the COMMANDS it produces: the right operation, the right key, the
  right content type, the right cache header, and multipart above the
  threshold. That is where the mistakes live — a driver that signs correctly
  but stores a video as application/octet-stream, or without a Cache-Control,
  is broken in ways only a real download reveals.

  Deliberately NOT a mock of the whole adapter: a mock that returns whatever
  the test wants proves nothing about what R2 will actually be asked to do.
*/

type Sent = { name: string; input: Record<string, unknown> }

function fakeR2() {
  const sent: Sent[] = []
  const store = new Map<string, { body: Buffer; type?: string }>()

  const r2 = new R2Storage({
    accountId: 'test-account',
    accessKeyId: 'test-key',
    secretAccessKey: 'test-secret',
    bucket: 'test-bucket',
  })

  /* Intercept at the client, so every command the driver builds is inspected. */
  const client = (r2 as unknown as { client: { send: unknown } }).client
  vi.spyOn(client as { send: (c: unknown) => unknown }, 'send').mockImplementation(
    async (command: unknown) => {
      const name = (command as { constructor: { name: string } }).constructor.name
      const input = (command as { input: Record<string, unknown> }).input
      sent.push({ name, input })

      switch (name) {
        case 'PutObjectCommand': {
          store.set(String(input.Key), {
            body: Buffer.from(input.Body as Buffer),
            type: input.ContentType as string,
          })
          return { ETag: '"stub"' }
        }
        case 'GetObjectCommand': {
          const hit = store.get(String(input.Key))
          if (!hit) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
          return { Body: { transformToByteArray: async () => hit.body } }
        }
        case 'HeadObjectCommand': {
          const hit = store.get(String(input.Key))
          if (!hit) throw Object.assign(new Error('NotFound'), { name: 'NotFound' })
          return { ContentLength: hit.body.length, ContentType: hit.type }
        }
        case 'DeleteObjectCommand':
          store.delete(String(input.Key))
          return {}
        case 'DeleteObjectsCommand': {
          for (const o of (input.Delete as { Objects: { Key: string }[] }).Objects) {
            store.delete(o.Key)
          }
          return { Deleted: [] }
        }
        /* lib-storage's multipart handshake. */
        case 'CreateMultipartUploadCommand':
          return { UploadId: 'multipart-1' }
        case 'UploadPartCommand':
          return { ETag: `"part-${input.PartNumber}"` }
        case 'CompleteMultipartUploadCommand':
          return { Location: 'https://stub', ETag: '"done"' }
        case 'AbortMultipartUploadCommand':
          return {}
        default:
          return {}
      }
    },
  )

  return { r2, sent, store }
}

afterEach(() => { vi.restoreAllMocks() })

describe('R2 driver — what it asks the bucket to do', () => {
  it('targets the right bucket and key', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('product/2026-08/abc/full.webp', Buffer.alloc(64), 'image/webp')

    const put = sent.find((s) => s.name === 'PutObjectCommand')!
    expect(put.input.Bucket).toBe('test-bucket')
    expect(put.input.Key).toBe('product/2026-08/abc/full.webp')
  })

  it('stores the CONTENT TYPE, so a CDN serves a video as a video', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('video/2026-08/abc/file.mp4', Buffer.alloc(64), 'video/mp4')
    expect(sent.find((s) => s.name === 'PutObjectCommand')!.input.ContentType).toBe('video/mp4')
  })

  it('stores an immutable Cache-Control by default', async () => {
    /*
      This has to be set at WRITE time. A CDN replays whatever headers the
      object carries, and by the time a request arrives the API is not in the
      path to add one. Keys contain random bytes, so immutable is safe: a
      changed file is always a new key.
    */
    const { r2, sent } = fakeR2()
    await r2.put('product/2026-08/abc/card.webp', Buffer.alloc(64), 'image/webp')
    expect(sent.find((s) => s.name === 'PutObjectCommand')!.input.CacheControl)
      .toBe('public, max-age=31536000, immutable')
  })

  it('honours an explicit Cache-Control', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('k', Buffer.alloc(8), 'text/plain', { cacheControl: 'no-store' })
    expect(sent.find((s) => s.name === 'PutObjectCommand')!.input.CacheControl).toBe('no-store')
  })

  it('never sends an ACL — R2 rejects requests that carry one', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('k', Buffer.alloc(8), 'image/webp')
    for (const s of sent) expect(s.input.ACL).toBeUndefined()
  })

  it('keeps the original filename as metadata, stripped to ASCII', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('k', Buffer.alloc(8), 'image/webp', { originalName: 'Salina Blanco – 600×600.jpg' })
    const meta = sent.find((s) => s.name === 'PutObjectCommand')!.input.Metadata as Record<string, string>
    expect(meta['original-name']).toBeTruthy()
    /* Non-ASCII in an S3 metadata header fails the whole upload rather than
       merely losing the accents. */
    expect(/^[\x20-\x7E]*$/.test(meta['original-name'])).toBe(true)
  })
})

describe('R2 driver — multipart', () => {
  it('uses a single PUT below the threshold', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('small', Buffer.alloc(1024 * 1024), 'video/mp4')

    expect(sent.some((s) => s.name === 'PutObjectCommand')).toBe(true)
    expect(sent.some((s) => s.name === 'CreateMultipartUploadCommand')).toBe(false)
  })

  it('switches to MULTIPART above it, so a big video is parts not one shot', async () => {
    /*
      The reason this matters: a 500MB single request must succeed entirely or
      be repeated entirely, and showroom Wi-Fi will drop it. As parts, only the
      failed part repeats.
    */
    const { r2, sent } = fakeR2()
    await r2.put('big', Buffer.alloc(9 * 1024 * 1024), 'video/mp4')

    expect(sent.some((s) => s.name === 'CreateMultipartUploadCommand'), 'should go multipart').toBe(true)
    expect(sent.some((s) => s.name === 'UploadPartCommand')).toBe(true)
    expect(sent.some((s) => s.name === 'CompleteMultipartUploadCommand')).toBe(true)
  })

  it('carries the content type and cache header through multipart too', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('big', Buffer.alloc(9 * 1024 * 1024), 'video/webm')
    const create = sent.find((s) => s.name === 'CreateMultipartUploadCommand')!
    expect(create.input.ContentType).toBe('video/webm')
    expect(create.input.CacheControl).toBe('public, max-age=31536000, immutable')
  })

  it('accepts a stream', async () => {
    const { r2, sent } = fakeR2()
    await r2.putStream('streamed', Readable.from(Buffer.alloc(2048)), 'application/pdf')
    expect(sent.length).toBeGreaterThan(0)
  })
})

describe('R2 driver — reads and deletes', () => {
  it('round-trips bytes', async () => {
    const { r2 } = fakeR2()
    const body = Buffer.from('brochure bytes')
    await r2.put('catalogue/2026-08/abc/file.pdf', body, 'application/pdf')
    expect(await r2.get('catalogue/2026-08/abc/file.pdf')).toEqual(body)
  })

  it('returns null for a missing object rather than throwing', async () => {
    /* A 404 must read as "not here", not as a 500. */
    const { r2 } = fakeR2()
    expect(await r2.get('nope')).toBeNull()
    expect(await r2.head('nope')).toBeNull()
    expect(await r2.getStream('nope')).toBeNull()
  })

  it('reports size and type from head without reading the body', async () => {
    const { r2, sent } = fakeR2()
    await r2.put('k', Buffer.alloc(1234), 'video/mp4')
    const meta = await r2.head('k')
    expect(meta).toEqual({ bytes: 1234, mime: 'video/mp4' })
    expect(sent.some((s) => s.name === 'GetObjectCommand')).toBe(false)
  })

  it('deleting something already gone is not an error', async () => {
    const { r2 } = fakeR2()
    await expect(r2.delete('never-existed')).resolves.toBeUndefined()
  })

  it('batches a multi-key delete into ONE call', async () => {
    /* Eight variants, eight round trips to a bucket, versus one. */
    const { r2, sent } = fakeR2()
    await r2.deleteMany(['a/full.webp', 'a/card.webp', 'a/thumb.webp', 'a/file.pdf'])

    const batches = sent.filter((s) => s.name === 'DeleteObjectsCommand')
    expect(batches).toHaveLength(1)
    expect((batches[0].input.Delete as { Objects: unknown[] }).Objects).toHaveLength(4)
    expect(sent.some((s) => s.name === 'DeleteObjectCommand')).toBe(false)
  })

  it('does nothing at all for an empty delete list', async () => {
    const { r2, sent } = fakeR2()
    await r2.deleteMany([])
    expect(sent).toHaveLength(0)
  })
})

describe('R2 driver — public URLs', () => {
  it('returns null with no public origin, so the API serves the bytes', async () => {
    const { r2 } = fakeR2()
    expect(r2.publicUrl('a/b.webp')).toBeNull()
  })

  it('returns a CDN URL when one is configured', () => {
    const r2 = new R2Storage({
      accountId: 'a', accessKeyId: 'b', secretAccessKey: 'c', bucket: 'd',
      publicUrl: 'https://assets.example.com/',
    })
    /* The trailing slash must not survive into a double-slashed URL. */
    expect(r2.publicUrl('product/2026-08/x/full.webp'))
      .toBe('https://assets.example.com/product/2026-08/x/full.webp')
  })
})

describe('R2 driver — health check', () => {
  it('treats a 404 as healthy: credentials and bucket resolved', async () => {
    const { r2 } = fakeR2()
    expect(await r2.healthCheck()).toEqual({ ok: true })
  })

  it('names the cause when credentials are wrong', async () => {
    const r2 = new R2Storage({ accountId: 'a', accessKeyId: 'b', secretAccessKey: 'c', bucket: 'd' })
    const client = (r2 as unknown as { client: { send: unknown } }).client
    vi.spyOn(client as { send: () => unknown }, 'send').mockRejectedValue(
      Object.assign(new Error('bad key'), { name: 'InvalidAccessKeyId' }),
    )
    const result = await r2.healthCheck()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('R2_ACCESS_KEY_ID')
  })

  it('names the cause when the bucket does not exist', async () => {
    const r2 = new R2Storage({ accountId: 'a', accessKeyId: 'b', secretAccessKey: 'c', bucket: 'missing' })
    const client = (r2 as unknown as { client: { send: unknown } }).client
    vi.spyOn(client as { send: () => unknown }, 'send').mockRejectedValue(
      Object.assign(new Error('no bucket'), { name: 'NoSuchBucket' }),
    )
    const result = await r2.healthCheck()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('R2_BUCKET')
  })
})

/*
  The two drivers must be interchangeable. Anything above the interface is
  written once and runs against either, so a behavioural difference here is a
  bug that only appears after deployment.
*/
describe('local and R2 behave the same way', () => {
  const dir = join(tmpdir(), `hybrid-storage-test-${Date.now()}`)
  let local: LocalStorage

  beforeEach(() => { local = new LocalStorage(dir) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('both round-trip bytes under the same key', async () => {
    const { r2 } = fakeR2()
    const body = Buffer.from('identical')
    const key = 'product/2026-08/abc/full.webp'

    await local.put(key, body, 'image/webp')
    await r2.put(key, body, 'image/webp')

    expect(await local.get(key)).toEqual(body)
    expect(await r2.get(key)).toEqual(body)
  })

  it('both return null for a missing key', async () => {
    const { r2 } = fakeR2()
    expect(await local.get('gone')).toBeNull()
    expect(await r2.get('gone')).toBeNull()
  })

  it('both report head for what exists and null for what does not', async () => {
    const { r2 } = fakeR2()
    await local.put('k.webp', Buffer.alloc(10), 'image/webp')
    await r2.put('k.webp', Buffer.alloc(10), 'image/webp')

    expect((await local.head('k.webp'))?.bytes).toBe(10)
    expect((await r2.head('k.webp'))?.bytes).toBe(10)
    expect(await local.head('absent')).toBeNull()
    expect(await r2.head('absent')).toBeNull()
  })

  it('both implement deleteMany', async () => {
    const { r2 } = fakeR2()
    await local.put('a/x.webp', Buffer.alloc(4), 'image/webp')
    await local.deleteMany(['a/x.webp'])
    expect(await local.get('a/x.webp')).toBeNull()
    await expect(r2.deleteMany(['a/x.webp'])).resolves.toBeUndefined()
  })

  it('local refuses a key that escapes its root; R2 keys cannot escape at all', async () => {
    /* Path traversal is a filesystem concern only — an object key is a name,
       not a path — but the local driver must still refuse it. */
    await expect(local.put('../../escape.txt', Buffer.alloc(1), 'text/plain')).rejects.toThrow()
  })
})
