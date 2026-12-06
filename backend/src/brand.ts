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

/*
  The company's own details, printed on the cover of every PDF in place of a
  picture. Set in backend/.env (COMPANY_NAME, COMPANY_ADDRESS, COMPANY_PHONE,
  COMPANY_EMAIL, COMPANY_WEBSITE, COMPANY_INSTAGRAM, COMPANY_FACEBOOK, COMPANY_GST); anything left empty is simply
  not printed. Read at call time, after config.ts has loaded the .env file.
*/
export interface CompanyDetails {
  name: string
  address: string
  phone: string
  email: string
  website: string
  instagram: string
  facebook: string
  gst: string
}

export function companyDetails(): CompanyDetails {
  const get = (k: string) => process.env[k]?.trim() ?? ''
  return {
    name: get('COMPANY_NAME') || 'Tile Theory',
    address: get('COMPANY_ADDRESS'),
    phone: get('COMPANY_PHONE'),
    email: get('COMPANY_EMAIL'),
    website: get('COMPANY_WEBSITE'),
    instagram: get('COMPANY_INSTAGRAM'),
    facebook: get('COMPANY_FACEBOOK'),
    gst: get('COMPANY_GST'),
  }
}
