import type { Readable } from 'node:stream'

/*
  Where uploaded bytes live.

  One interface, two implementations: local disk for development, and
  Cloudflare R2 for anything deployed. R2 specifically because it charges NO
  EGRESS — client phones downloading PDFs and streaming video is pure egress,
  and it is the one cost in this system that grows with actual use.

  Nothing above this interface knows or cares which is in use.
*/

export interface StoredObject {
  key: string
  bytes: number
  mime: string
}

export interface PutOptions {
  /**
   * Cache-Control to store WITH the object.
   *
   * This matters more on a bucket than on disk. A CDN serves back whatever
   * headers the object carries, so caching has to be decided at write time —
   * by the time a request arrives, the API is not in the path to add it.
   *
   * Defaults to one immutable year, which is safe because keys contain random
   * bytes: a changed file is always a NEW key, so a cached copy can never be
   * the wrong one.
   */
  cacheControl?: string
  /** Original filename, kept as object metadata for operators. */
  originalName?: string
}

export interface StorageAdapter {
  readonly name: string

  /** Writes bytes under `key`, overwriting any existing object. */
  put(key: string, body: Buffer, mime: string, opts?: PutOptions): Promise<StoredObject>

  /**
   * Writes from a stream, for bodies too large to want in memory.
   *
   * Optional: a driver that cannot stream simply omits it and callers fall
   * back to put(). The R2 driver implements it with a multipart upload, which
   * is what makes a 500MB video a sequence of small parts rather than one
   * request that must succeed or be repeated in full.
   */
  putStream?(key: string, body: Readable, mime: string, opts?: PutOptions): Promise<StoredObject>

  get(key: string): Promise<Buffer | null>

  /**
   * Streams an object, so serving a large video does not first pull the whole
   * thing into memory. Optional for the same reason as putStream.
   */
  getStream?(key: string): Promise<Readable | null>

  /** Byte length and mime without reading the whole object. */
  head(key: string): Promise<{ bytes: number; mime: string } | null>

  delete(key: string): Promise<void>

  /**
   * Deletes many keys at once.
   *
   * Optional, but worth having: removing an asset means removing every variant,
   * and on a bucket that is one round trip instead of eight.
   */
  deleteMany?(keys: string[]): Promise<void>

  /**
   * A URL the browser can fetch directly, when the driver can offer one.
   *
   * Local disk returns null and the API streams the bytes itself. A bucket
   * behind a CDN returns a public URL and the API steps out of the way
   * entirely — which is the whole point of R2's free egress, and also what
   * gives video its range requests and seeking for free.
   */
  publicUrl(key: string): string | null

  /**
   * Confirms the driver can actually reach its store.
   *
   * Called at boot. A misconfigured bucket that only fails on the first upload
   * fails in front of whoever is uploading; failing at startup puts the error
   * in front of whoever deployed it.
   */
  healthCheck?(): Promise<{ ok: true } | { ok: false; reason: string }>
}

/** One immutable year. Safe because every key contains random bytes. */
export const IMMUTABLE = 'public, max-age=31536000, immutable'
