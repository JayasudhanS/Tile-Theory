import { type Mailer } from './email/contract.js'
import { ConsoleMailer } from './email/console.js'
import { ResendMailer } from './email/resend.js'

/*
  Delivering an invitation or a recovery link.

  This file chooses a driver and nothing else. The contract lives in
  email/contract.ts, the implementations beside it, so adding a provider means
  adding one file and one case rather than editing the thing every caller
  imports.

  The link itself is built in the contract rather than by the caller, so every
  route produces the same URL shape and APP_URL is honoured in one place.
*/

export { resetLink, setupLink } from './email/contract.js'
export type { Mailer, DeliveryResult } from './email/contract.js'

function build(): Mailer {
  const driver = process.env.MAIL_DRIVER ?? 'console'
  switch (driver) {
    case 'console':
      return new ConsoleMailer()

    case 'resend': {
      /*
        Every missing value at once, not one per restart.

        Configuring a mail provider is a sequence of small mistakes — the key,
        the from address, the domain verification — and a server that reports
        only the first one turns a five-minute job into five restarts.
      */
      const apiKey = process.env.RESEND_API_KEY?.trim()
      const from = process.env.MAIL_FROM?.trim()
      const missing = [
        !apiKey && 'RESEND_API_KEY',
        !from && 'MAIL_FROM',
      ].filter(Boolean)

      if (missing.length) {
        throw new Error(
          `MAIL_DRIVER=resend needs ${missing.join(' and ')} in backend/.env. ` +
          `Get the key from resend.com → API Keys; MAIL_FROM must be an address ` +
          `on a domain you have verified there (or onboarding@resend.dev while testing).`,
        )
      }

      return new ResendMailer(apiKey!, from!, process.env.MAIL_REPLY_TO?.trim() || undefined)
    }

    default:
      throw new Error(
        `Unknown MAIL_DRIVER "${driver}". Implemented: "console", "resend". ` +
        `Add another in src/auth/email/ to support a different provider.`,
      )
  }
}

export const mailer: Mailer = build()
