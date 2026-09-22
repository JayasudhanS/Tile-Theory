import { mkdir, writeFile, readFile, stat, unlink, rmdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { dirname, join, resolve, sep } from 'node:path'
import type { StorageAdapter, StoredObject } from './adapter.js'

/*
  Local disk storage.

  This is the development and single-box driver. Keys are treated as relative
  paths under one root, and every key is resolved and checked against that root
  before touching the filesystem — a key is attacker-influenced data, and
  "../../etc/passwd" must land nowhere.
*/

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
}

export class LocalStorage implements StorageAdapter {
  readonly name = 'local'
  private readonly root: string

  constructor(root: string) {
    this.root = resolve(root)
  }

  /* Refuses any key that escapes the root, however it is spelled. */
  private pathFor(key: string): string {
    const target = resolve(join(this.root, key))
    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw new Error(`Refusing to touch a path outside storage: ${key}`)
    }
    return target
  }

  async put(key: string, body: Buffer, mime: string): Promise<StoredObject> {
    const path = this.pathFor(key)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, body)
    return { key, bytes: body.length, mime }
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathFor(key))
    } catch {
      return null
    }
  }

  async head(key: string): Promise<{ bytes: number; mime: string } | null> {
    try {
      const info = await stat(this.pathFor(key))
      const ext = key.slice(key.lastIndexOf('.')).toLowerCase()
      return { bytes: info.size, mime: MIME_BY_EXT[ext] ?? 'application/octet-stream' }
    } catch {
      return null
    }
  }

  async delete(key: string): Promise<void> {
    const path = this.pathFor(key)
    try {
      await unlink(path)
    } catch {
      /* Already gone is the desired end state. */
    }

    /*
      Object storage has no directories, but a filesystem does — and deleting
      assets one variant at a time would otherwise leave an empty folder behind
      for every asset ever removed. rmdir fails harmlessly while siblings
      remain, so this only takes effect on the last variant.
    */
    let dir = dirname(path)
    while (dir !== this.root && dir.startsWith(this.root + sep)) {
      try {
        await rmdir(dir)
        dir = dirname(dir)
      } catch {
        break
      }
    }
  }

  /* No direct URL — the API streams these, so access rules stay in one place. */
  publicUrl(): string | null {
    return null
  }

  /*
    Streaming write. Buffers first, then writes — the file is on one disk, so
    there is nothing to gain by chunking and a partial write would be worse
    than a delayed one. Present so callers can use one code path whichever
    driver is configured; the R2 driver is where streaming genuinely pays.
  */
  async putStream(key: string, body: Readable, mime: string): Promise<StoredObject> {
    const chunks: Buffer[] = []
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string))
    }
    return this.put(key, Buffer.concat(chunks), mime)
  }

  async getStream(key: string): Promise<Readable | null> {
    const path = this.pathFor(key)
    try {
      await stat(path)
    } catch {
      return null
    }
    return createReadStream(path)
  }

  /* Sequential is fine on a filesystem — there are no round trips to batch. */
  async deleteMany(keys: string[]): Promise<void> {
    for (const key of keys) await this.delete(key)
  }

  /* The directory is created on demand by put(), so there is nothing that can
     be misconfigured the way a bucket can. */
  async healthCheck(): Promise<{ ok: true }> {
    return { ok: true }
  }
}
