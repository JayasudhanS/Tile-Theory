import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

/*
  Password hashing with scrypt from node:crypto.

  Deliberately not bcrypt or argon2: both are native modules that need
  compilation, and that already cost us once when better-sqlite3 failed to build
  on Node 24. scrypt is memory-hard, built in, and needs no toolchain on any
  deployment target.

  Stored format:  scrypt$N$r$p$<salt-hex>$<hash-hex>
  The parameters travel with the hash, so they can be raised later without
  invalidating existing passwords — an old hash still verifies against its own
  recorded cost.
*/

const scryptAsync = promisify(scrypt) as (
  password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number },
) => Promise<Buffer>

/* ~100ms on modern hardware; raise N as machines get faster. */
const PARAMS = { N: 16384, r: 8, p: 1 }
const KEY_LENGTH = 64
const SALT_BYTES = 16

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const derived = await scryptAsync(password.normalize('NFKC'), salt, KEY_LENGTH, PARAMS)
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('hex')}$${derived.toString('hex')}`
}

/*
  Verifies a password. Returns false rather than throwing on a malformed stored
  hash — a corrupt record must read as "wrong password", never as a crash that
  could be probed for information.
*/
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$')
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false

    const [, rawN, rawR, rawP, saltHex, hashHex] = parts as [string, string, string, string, string, string]
    const N = Number.parseInt(rawN, 10)
    const r = Number.parseInt(rawR, 10)
    const p = Number.parseInt(rawP, 10)
    if (!N || !r || !p) return false

    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(hashHex, 'hex')
    if (salt.length === 0 || expected.length === 0) return false

    const derived = await scryptAsync(password.normalize('NFKC'), salt, expected.length, { N, r, p })

    /* Constant-time: a length check first, because timingSafeEqual throws on
       mismatched lengths and that throw would itself leak information. */
    if (derived.length !== expected.length) return false
    return timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

/*
  Minimum viable password rules. Deliberately about length rather than character
  classes — a long passphrase beats a short one with a symbol in it, and awkward
  rules push showroom staff towards writing passwords on a sticky note.
*/
export function checkPasswordStrength(password: string): string | null {
  if (password.length < 10) return 'Password must be at least 10 characters.'
  if (password.length > 200) return 'Password must be under 200 characters.'
  const common = ['password', '1234567890', 'qwertyuiop', 'letmein123', 'hybrid1234']
  if (common.some((c) => password.toLowerCase().includes(c))) {
    return 'That password is too easy to guess. Try a short phrase instead.'
  }
  return null
}
