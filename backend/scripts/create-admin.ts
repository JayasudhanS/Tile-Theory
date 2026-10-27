import { randomBytes } from 'node:crypto'
import * as usersRepo from '../src/auth/users.js'

/*
  Creates the first administrator, or adds another one later.

    npm run auth:create-admin -- owner@studio.com
    npm run auth:create-admin -- owner@studio.com "a long passphrase here"

  With no password given, a strong one is generated and printed once. Nothing is
  ever defaulted to a known value: a hardcoded first password is the single most
  reliable way for a deployment to end up publicly writable.
*/

const [emailArg, passwordArg] = process.argv.slice(2)

if (!emailArg) {
  console.error('Usage: npm run auth:create-admin -- <email> [password]')
  process.exit(1)
}

/* Readable but high-entropy: this may be typed on an iPad on-screen keyboard. */
function generatePassword(): string {
  const words = ['amber', 'basalt', 'cobalt', 'dune', 'ember', 'fresco', 'granite', 'harbour',
                 'indigo', 'jasper', 'kiln', 'lumen', 'marble', 'onyx', 'quarry', 'slate',
                 'terra', 'umber', 'verde', 'willow']
  const pick = () => words[randomBytes(1)[0]! % words.length]
  const digits = String(100 + (randomBytes(2).readUInt16BE(0) % 900))
  return `${pick()}-${pick()}-${pick()}-${digits}`
}

const password = passwordArg || generatePassword()

try {
  const existing = await usersRepo.countUsers()
  const user = await usersRepo.createUser({ email: emailArg, password, role: 'admin' })

  console.log(`\nAdministrator created`)
  console.log(`  email    : ${user.email}`)
  if (!passwordArg) {
    console.log(`  password : ${password}`)
    console.log(`\n  This is shown once and is not recoverable. Save it now.`)
  }
  if (existing === 0) console.log(`\n  This is the first account — Tile Theory is no longer open.`)
  process.exit(0)
} catch (err) {
  console.error(`\nCould not create the account: ${(err as Error).message}`)
  process.exit(1)
}
