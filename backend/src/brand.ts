import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
  The Tile Theory logo, for the things the server draws itself: the client's
  share page and the PDF. A transparent PNG, so it sits on either paper tone.
  A missing file must never stop a share, so callers fall back to the name in type.
*/
const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'tile-theory-logo.png')

let cached: Buffer | null | undefined

export function logoPng(): Buffer | null {
  if (cached === undefined) {
    try { cached = readFileSync(file) } catch { cached = null }
  }
  return cached
}

export function logoDataUri(): string | null {
  const b = logoPng()
  return b ? `data:image/png;base64,${b.toString('base64')}` : null
}
