import { join } from 'node:path'
import { ASSETS_DIR } from '../config.js'
import { LocalStorage } from './local.js'
import { R2Storage } from './r2.js'
import type { StorageAdapter } from './adapter.js'

/*
  Picks the storage driver.

  `local` writes to disk under backend/assets/uploads and is the development
  default — it needs no credentials and no network, so a fresh clone runs.

  `r2` is what anything deployed should use. Media lives on one machine under
  the local driver, so a dead box takes the photography with it; that
  durability is the real argument for a bucket, ahead of the egress saving.

  Everything above this file is written against the interface, so switching is
  four environment variables and a restart.
*/

const driver = process.env.STORAGE_DRIVER ?? 'local'

/*
  Missing configuration is reported ALL AT ONCE and by name.

  Discovering the variables one at a time across four restarts is a miserable
  way to deploy, and each restart looks like a different failure.
*/
function requireR2Config() {
  const values = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET,
  }

  const missing = Object.entries(values).filter(([, v]) => !v).map(([k]) => k)
  if (missing.length > 0) {
    throw new Error(
      `STORAGE_DRIVER=r2 but ${missing.length} setting(s) are missing: ${missing.join(', ')}.\n` +
      `Add them to backend/.env — see .env.example for where each one comes from ` +
      `in the Cloudflare dashboard.`,
    )
  }

  return {
    accountId: values.R2_ACCOUNT_ID!,
    accessKeyId: values.R2_ACCESS_KEY_ID!,
    secretAccessKey: values.R2_SECRET_ACCESS_KEY!,
    bucket: values.R2_BUCKET!,
    publicUrl: process.env.R2_PUBLIC_URL,
  }
}

function build(): StorageAdapter {
  switch (driver) {
    case 'local':
      return new LocalStorage(join(ASSETS_DIR, 'uploads'))
    case 'r2':
      return new R2Storage(requireR2Config())
    default:
      throw new Error(
        `Unknown STORAGE_DRIVER "${driver}". Expected "local" or "r2".`,
      )
  }
}

export const storage = build()

/*
  Confirms the store is reachable, at boot rather than on the first upload.

  A misconfigured bucket that only fails when someone uploads fails in front of
  whoever is uploading — usually mid-task, with a client waiting. Failing at
  startup puts the error in front of whoever deployed it, which is where it can
  actually be fixed.

  Deliberately NOT fatal: the showroom serves its catalogue, its PDFs and its
  share pages perfectly well while uploads are broken, and taking the whole app
  down over a storage misconfiguration would turn a degraded feature into an
  outage.
*/
export async function verifyStorage(): Promise<void> {
  if (!storage.healthCheck) return

  const result = await storage.healthCheck()
  if (result.ok) {
    console.log(`  storage   : ${storage.name}${storage.publicUrl('x') ? ' (public CDN)' : ''}`)
    return
  }

  console.error('')
  console.error(`  STORAGE (${storage.name}) IS NOT USABLE`)
  console.error(`  ${result.reason}`)
  console.error('  Uploads will fail until this is fixed. Everything else keeps working.')
  console.error('')
}

export { IMMUTABLE } from './adapter.js'
export type { StorageAdapter, StoredObject, PutOptions } from './adapter.js'
