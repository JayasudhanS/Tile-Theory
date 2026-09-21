import { describe, it, expect } from 'vitest'
import { hashPassword, verifyPassword, checkPasswordStrength } from '../src/auth/passwords.js'
import { createSession, resolveSession, revokeSession, revokeAllSessions } from '../src/auth/sessions.js'
import { createUser, findByEmail, deleteUser } from '../src/auth/users.js'

/*
  Auth is the one area where a silent failure is a security incident rather than
  a bug, so these tests assert the negative cases as hard as the positive ones.
*/

const uniqueEmail = () => `t-${Date.now()}-${Math.random().toString(16).slice(2)}@hybrid.test`

describe('password hashing', () => {
  it('verifies a correct password', async () => {
    const stored = await hashPassword('correct horse battery staple')
    expect(await verifyPassword('correct horse battery staple', stored)).toBe(true)
  })

  it('rejects a wrong password', async () => {
    const stored = await hashPassword('correct horse battery staple')
    expect(await verifyPassword('Correct horse battery staple', stored)).toBe(false)
    expect(await verifyPassword('', stored)).toBe(false)
  })

  it('never stores the password in the hash', async () => {
    const secret = 'tile-showroom-2026'
    const stored = await hashPassword(secret)
    expect(stored).not.toContain(secret)
  })

  it('salts — the same password hashes differently every time', async () => {
    const a = await hashPassword('same-password')
    const b = await hashPassword('same-password')
    expect(a).not.toBe(b)
    // Both must still verify, which is what proves the salt is stored with it.
    expect(await verifyPassword('same-password', a)).toBe(true)
    expect(await verifyPassword('same-password', b)).toBe(true)
  })

  it('does not throw on a malformed stored value', async () => {
    // A corrupted row must read as "no match", never crash the login route.
    for (const junk of ['', 'not-a-hash', '$$$', 'a:b:c']) {
      expect(await verifyPassword('anything', junk)).toBe(false)
    }
  })

  it('rejects weak passwords and accepts reasonable ones', () => {
    expect(checkPasswordStrength('short')).toBeTruthy()
    expect(checkPasswordStrength('a-perfectly-reasonable-passphrase')).toBeNull()
  })
})

describe('sessions', () => {
  it('issues a token that resolves to its user, and stops resolving once revoked', async () => {
    const email = uniqueEmail()
    const user = await createUser({ email, password: 'a-perfectly-reasonable-passphrase', name: 'Test', role: 'admin' })

    const { token } = await createSession(user.id, 'vitest')
    const resolved = await resolveSession(token)
    expect(resolved?.id).toBe(user.id)
    expect(resolved?.email).toBe(email.toLowerCase())

    /* The whole reason this is a database table rather than a JWT: an iPad left
       in a showroom has to be cut off NOW, not at token expiry. */
    await revokeSession(token)
    expect(await resolveSession(token)).toBeNull()

    await deleteUser(user.id)
  })

  it('never resolves a made-up token', async () => {
    expect(await resolveSession('not-a-real-token')).toBeNull()
    expect(await resolveSession('')).toBeNull()
  })

  it('revokes every session for a user at once', async () => {
    const user = await createUser({ email: uniqueEmail(), password: 'a-perfectly-reasonable-passphrase', name: 'T', role: 'admin' })
    const a = await createSession(user.id, 'ipad')
    const b = await createSession(user.id, 'desk')

    await revokeAllSessions(user.id)
    expect(await resolveSession(a.token)).toBeNull()
    expect(await resolveSession(b.token)).toBeNull()

    await deleteUser(user.id)
  })

  it('does not resolve a session belonging to a disabled user', async () => {
    const user = await createUser({ email: uniqueEmail(), password: 'a-perfectly-reasonable-passphrase', name: 'T', role: 'admin' })
    const { token } = await createSession(user.id)
    const { setDisabled } = await import('../src/auth/users.js')
    await setDisabled(user.id, true)

    expect(await resolveSession(token)).toBeNull()
    await deleteUser(user.id)
  })
})

describe('users', () => {
  it('treats email as case-insensitive', async () => {
    const email = uniqueEmail().toUpperCase()
    const user = await createUser({ email, password: 'a-perfectly-reasonable-passphrase', name: 'T', role: 'admin' })
    expect(await findByEmail(email.toLowerCase())).toBeTruthy()
    await deleteUser(user.id)
  })
})
