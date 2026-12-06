import { createHash } from 'node:crypto'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { storage } from '../storage/index.js'
import { catalogueVersion } from '../repo/catalogue.js'
import { ASSETS_DIR } from '../config.js'

/*
  Cached PDF renders.

  The full product range is ~930KB and takes real work to draw; before this it
  was redrawn from scratch every time anyone tapped a brochure, and again for
  every client who opened a share link.

  The rule this must never break is the one the whole document story rests on:
  a PDF always carries CURRENT specifications (spec §19). So the cache key
  includes a fingerprint of the catalogue, and any write to the catalogue changes
  that fingerprint and therefore every key derived from it. A cached PDF is only
  ever reused while the catalogue behind it is genuinely unchanged — correctness
  is a property of the key, not of remembering to clear anything.

  Entries live in the storage adapter alongside assets, so they survive a restart
  and move to object storage when that driver arrives.
*/

const PREFIX = 'pdf'

/*
  The fingerprint is read fresh on every request, deliberately.

  There WAS a five-second in-process memo here, cleared by invalidateVersion()
  from the admin routes. It was removed, because it quietly contradicted the
  paragraph above: with a memo, correctness stopped being a property of the key
  and went back to depending on someone remembering to clear it — and only the
  HTTP route layer ever did. A write arriving any other way — the bulk importer,
  a seed, a maintenance script — left the fingerprint stale for up to five
  seconds, and a client opening their link inside that window was served a
  document built from the OLD catalogue. Wrong specifications on a document the
  client keeps is the one failure this system must not have.

  The measurement that settled it: catalogueVersion() costs 0.386 ms, so at 200
  PDF requests a day the memo was saving 77 ms per day in total. That is not a
  price worth paying for a correctness hazard.
*/
async function version(): Promise<string> {
  return `${await catalogueVersion()}-${LAYOUT}`
}

/*
  THE DOCUMENT'S OWN VERSION. A change to what the PDF prints — not to the
  catalogue — must retire every cached copy too, or clients keep receiving the
  old layout. Bump this whenever generate.js changes its output.
    codes-1  tiles named by product code only
    codes-5  board cards print the tile's own photograph, not a drawn face
*/
const LAYOUT = 'codes-5'

/**
 * The cache key for one document.
 *
 * `identity` must capture everything that changes the output apart from the
 * catalogue: which bundle, its client and project names, its sections.
 */
export async function keyFor(identity: unknown, ext = 'pdf'): Promise<string> {
  const v = await version()
  const hash = createHash('sha256')
    .update(v)
    .update(' ')
    .update(JSON.stringify(identity))
    .digest('hex')
  return `${PREFIX}/${v}/${hash.slice(0, 32)}.${ext}`
}

/**
 * Renders through the cache.
 *
 * Returns the bytes and whether they came from a previous render, so the caller
 * can set an ETag and report the hit.
 */
export async function withCache(
  identity: unknown,
  render: () => Promise<Buffer>,
  /* A board picture is derived from the catalogue exactly as a PDF is, so it
     shares the rule above — and the pruning — under its own extension. */
  opts: { ext?: string; type?: string } = {},
): Promise<{ body: Buffer; hit: boolean; key: string }> {
  const key = await keyFor(identity, opts.ext ?? 'pdf')

  const cached = await storage.get(key)
  if (cached && cached.length > 0) return { body: cached, hit: true, key }

  const body = await render()
  try {
    await storage.put(key, body, opts.type ?? 'application/pdf')
  } catch (err) {
    /* A cache that cannot write is slow, not broken — the client still gets
       their document. */
    console.error('[pdf-cache] could not store render:', err)
  }
  return { body, hit: false, key }
}

/**
 * Deletes renders made against older catalogue versions.
 *
 * Keys are namespaced by fingerprint, so anything outside the current one is
 * already unreachable — this reclaims space and never affects correctness.
 */
export async function pruneStale(): Promise<number> {
  const current = await version()
  const root = join(ASSETS_DIR, 'uploads', PREFIX)
  let removed = 0
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === current) continue
      await rm(join(root, entry.name), { recursive: true, force: true })
      removed++
    }
  } catch {
    /* Nothing cached yet, or a driver without a filesystem. */
  }
  return removed
}
