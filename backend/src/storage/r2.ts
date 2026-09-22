import { Readable } from 'node:stream'
import {
  S3Client, GetObjectCommand, HeadObjectCommand,
  DeleteObjectCommand, DeleteObjectsCommand, PutObjectCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import type { StorageAdapter, StoredObject, PutOptions } from './adapter.js'
import { IMMUTABLE } from './adapter.js'

/*
  Cloudflare R2.

  R2 speaks the S3 API, so this is an S3 client pointed at an R2 endpoint. Three
  things about R2 in particular shape the code below:

  1. NO EGRESS CHARGE. That is why R2 and not S3: every client phone that scans
     a QR code and downloads a PDF, and every video played, is pure egress —
     the one cost here that grows with actual use. On S3 a busy showroom becomes
     an expensive one.

  2. THE REGION IS ALWAYS "auto". R2 has no regions in the S3 sense, but the
     SDK requires the field. Anything else is silently accepted and then fails
     signature verification in a way that reads like bad credentials.

  3. NO ACLs. R2 rejects requests carrying an S3 ACL parameter outright, so
     nothing here sets one. Public access is a bucket-level setting configured
     once in the Cloudflare dashboard, not something an upload asks for.
*/

export interface R2Config {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  /** Public CDN origin, e.g. https://assets.example.com. Optional. */
  publicUrl?: string
}

/*
  Multipart threshold and part size.

  Under 8MB a single PutObject is one round trip and finishes faster than the
  three-call multipart handshake. Above it, splitting matters: a 500MB video as
  one request must succeed entirely or be repeated entirely, and any blip
  anywhere in those minutes costs the whole upload. As parts, only the failed
  part repeats.

  8MB parts with 4 in flight keeps peak memory around 32MB per upload while
  staying well inside R2's 10,000-part ceiling — 8MB × 10,000 is 80GB, far
  beyond anything a showroom will upload.
*/
const MULTIPART_THRESHOLD = 8 * 1024 * 1024
const PART_SIZE = 8 * 1024 * 1024
const PART_CONCURRENCY = 4

export class R2Storage implements StorageAdapter {
  readonly name = 'r2'
  private readonly client: S3Client
  private readonly bucket: string
  private readonly cdn: string | null

  constructor(config: R2Config) {
    this.bucket = config.bucket
    this.cdn = config.publicUrl?.replace(/\/$/, '') ?? null

    this.client = new S3Client({
      /* R2 has no regions; "auto" is the required literal. */
      region: 'auto',
      endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      /*
        Retry transient failures. Showroom Wi-Fi and a 300MB video are a
        combination that WILL drop connections; without retries a single blip
        loses an upload the owner waited minutes for.
      */
      maxAttempts: 4,
      requestHandler: {
        requestTimeout: 10 * 60_000,   // a large video is genuinely slow
        connectionTimeout: 15_000,
      },
    })
  }

  /* --------------------------------------------------------------- write */

  async put(key: string, body: Buffer, mime: string, opts: PutOptions = {}): Promise<StoredObject> {
    if (body.length >= MULTIPART_THRESHOLD) {
      return this.putStream(key, Readable.from(body), mime, { ...opts, knownLength: body.length })
    }

    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentType: mime,
      ContentLength: body.length,
      CacheControl: opts.cacheControl ?? IMMUTABLE,
      Metadata: metadataFor(opts),
    }))

    return { key, bytes: body.length, mime }
  }

  /*
    Multipart upload.

    lib-storage handles the create/upload-parts/complete dance, retries a failed
    part rather than the whole transfer, and aborts the upload on an
    unrecoverable error — which matters on a bucket, because an abandoned
    multipart upload keeps billing for the parts already stored until something
    cleans it up.
  */
  async putStream(
    key: string,
    body: Readable,
    mime: string,
    opts: PutOptions & { knownLength?: number } = {},
  ): Promise<StoredObject> {
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: mime,
        CacheControl: opts.cacheControl ?? IMMUTABLE,
        Metadata: metadataFor(opts),
      },
      queueSize: PART_CONCURRENCY,
      partSize: PART_SIZE,
      /* Without this an interrupted upload leaves parts behind, silently
         accruing storage charges for something nobody can download. */
      leavePartsOnError: false,
    })

    const result = await upload.done()
    const bytes = opts.knownLength
      ?? (typeof result === 'object' && result && 'Size' in result ? Number(result.Size) : 0)

    return { key, bytes, mime }
  }

  /* ---------------------------------------------------------------- read */

  async get(key: string): Promise<Buffer | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))
      if (!res.Body) return null
      return Buffer.from(await res.Body.transformToByteArray())
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async getStream(key: string): Promise<Readable | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))
      return (res.Body as Readable | undefined) ?? null
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async head(key: string): Promise<{ bytes: number; mime: string } | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      return {
        bytes: res.ContentLength ?? 0,
        mime: res.ContentType ?? 'application/octet-stream',
      }
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  /* -------------------------------------------------------------- delete */

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
    } catch (err) {
      /* Already gone is the desired end state, not a failure. */
      if (!isNotFound(err)) throw err
    }
  }

  /*
    Removing an asset means removing every variant. One batched call instead of
    eight round trips — and S3 batch delete does not error on keys that were
    never there, which is exactly the behaviour wanted when a variant list is
    deliberately broader than any single asset uses.
  */
  async deleteMany(keys: string[]): Promise<void> {
    if (keys.length === 0) return

    /* The API caps a batch at 1000 objects. */
    for (let i = 0; i < keys.length; i += 1000) {
      const slice = keys.slice(i, i + 1000)
      await this.client.send(new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: { Objects: slice.map((Key) => ({ Key })), Quiet: true },
      }))
    }
  }

  /* --------------------------------------------------------------- serve */

  /*
    Returns a CDN URL when one is configured, so the API stops proxying bytes
    it has no reason to touch. This is where R2's free egress is actually
    collected — and it hands video its range requests and seeking for free,
    which the local driver has to implement itself.

    Null when no public origin is set: the bucket may be private, in which case
    the API serving the bytes is the correct behaviour, not a fallback.
  */
  publicUrl(key: string): string | null {
    return this.cdn ? `${this.cdn}/${key}` : null
  }

  /* -------------------------------------------------------------- health */

  async healthCheck(): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      /*
        HEAD on a key that will not exist. A 404 proves credentials, endpoint
        and bucket all resolved; anything else is a real configuration fault.
        Deliberately not a write — a health check should not leave litter.
      */
      await this.client.send(new HeadObjectCommand({
        Bucket: this.bucket,
        Key: '__hybrid_healthcheck__',
      }))
      return { ok: true }
    } catch (err) {
      if (isNotFound(err)) return { ok: true }

      const name = (err as { name?: string })?.name ?? ''
      const reason =
        name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch'
          ? 'R2 rejected the credentials. Check R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.'
          : name === 'NoSuchBucket'
            ? `No bucket named "${this.bucket}". Check R2_BUCKET.`
            : `Could not reach R2 (${name || 'unknown error'}). Check R2_ACCOUNT_ID and your connection.`
      return { ok: false, reason }
    }
  }
}

/*
  A 404 arrives under several names depending on the operation — NotFound from
  HEAD, NoSuchKey from GET — and older SDK paths surface it only as a status
  code. Missing them turns "this file is not here" into a 500.
*/
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } }
  return e?.name === 'NotFound'
    || e?.name === 'NoSuchKey'
    || e?.$metadata?.httpStatusCode === 404
}

/*
  Object metadata must be ASCII: S3 rejects non-ASCII header values, and a
  product photographed as "Salina Blanco – 600×600.jpg" would otherwise fail
  the upload rather than merely losing its accents.
*/
function metadataFor(opts: PutOptions): Record<string, string> | undefined {
  if (!opts.originalName) return undefined
  const safe = opts.originalName.replace(/[^\x20-\x7E]/g, '').slice(0, 200)
  return safe ? { 'original-name': safe } : undefined
}
