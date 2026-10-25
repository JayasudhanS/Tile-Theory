/*
  IS THIS CONFIGURATION SAFE TO RUN AS PRODUCTION?

  Development is forgiving on purpose: no .env at all still gives a working
  server, with the QR address guessed from the machine's LAN card. That is
  exactly wrong for a deployed server, where the same guess prints a QR code
  that no client's phone can open. So with NODE_ENV=production the server
  refuses to start on a configuration that would quietly misbehave, and says
  what to set — rather than starting, looking healthy, and failing in front of
  a client.

  `fatal` stops the boot. `warnings` are printed and the server runs: they are
  choices that are legitimate on some deployments (local disk on a single
  machine) but worth saying out loud.
*/

export interface ConfigReport {
  fatal: string[]
  warnings: string[]
}

const PRIVATE_HOST = /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i

export function checkProductionConfig(env: Record<string, string | undefined>): ConfigReport {
  const fatal: string[] = []
  const warnings: string[] = []
  /* An operator who really does run on a LAN, over plain http, says so. */
  const lanOk = /^(1|true|yes)$/i.test(env.ALLOW_INSECURE_HTTP ?? '')

  const raw = env.PUBLIC_URL?.trim()
  if (!raw) {
    fatal.push(
      'PUBLIC_URL is not set. It is the address clients\' phones open after scanning a QR code, ' +
      'and without it the server would print this machine\'s LAN address. ' +
      'Set it to the public https origin, e.g. PUBLIC_URL=https://showroom.example.com',
    )
  } else {
    let url: URL | null = null
    try { url = new URL(raw) } catch { /* reported below */ }
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      fatal.push(`PUBLIC_URL ("${raw}") is not a valid http(s) address.`)
    } else {
      if (/^(localhost|127\.|\[?::1\]?$)/i.test(url.hostname)) {
        fatal.push(`PUBLIC_URL points at ${url.hostname}, which a client's phone cannot reach. Use the public address.`)
      } else if (PRIVATE_HOST.test(url.hostname) && !lanOk) {
        fatal.push(
          `PUBLIC_URL (${url.hostname}) is a private network address, reachable only on that network. ` +
          'Use the public https address — or set ALLOW_INSECURE_HTTP=true if this really is a LAN-only showroom.',
        )
      }
      if (url.protocol === 'http:' && !lanOk) {
        fatal.push(
          'PUBLIC_URL is plain http. Sign-in tokens and passwords would cross the network unencrypted. ' +
          'Use https — or set ALLOW_INSECURE_HTTP=true if this really is a LAN-only showroom.',
        )
      }
    }
  }

  if ((env.STORAGE_DRIVER ?? 'local') === 'local') {
    warnings.push('STORAGE_DRIVER is "local": uploaded photos and panoramas live on this machine\'s disk. Back up backend/assets, or use STORAGE_DRIVER=r2.')
  }
  if (!env.DATABASE_URL) {
    warnings.push('DATABASE_URL is not set, so the database is the file backend/.data/hybrid.db. Back it up (see README → Backups).')
  }
  if (!env.TRUST_PROXY && /^https:/i.test(raw ?? '')) {
    warnings.push('TRUST_PROXY is not set. Behind a reverse proxy every visitor then shares the proxy\'s address, and so one login-attempt allowance. Set TRUST_PROXY=1 for one proxy.')
  }
  if (!env.RESEND_API_KEY) {
    warnings.push('No email provider is configured: password-reset and invitation links are not emailed.')
  }
  if (!env.OPENAI_API_KEY && !env.GEMINI_API_KEY && !env.GOOGLE_API_KEY) {
    warnings.push('No image-generation key is set: AI mockups and 360° rooms are unavailable.')
  }
  return { fatal, warnings }
}
