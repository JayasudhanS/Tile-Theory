import type { Mailer, DeliveryResult } from './contract.js'
import { resetLink, setupLink } from './contract.js'
import { invitationMessage, passwordResetMessage, type Message } from './templates.js'

/*
  Resend, over plain fetch.

  No SDK. The whole API surface used here is one POST to one endpoint with a
  bearer token — a dependency to wrap that would be more code to audit than the
  code it replaces, and it would put a supply-chain hop in front of the one
  request that carries account-recovery links.

  WHAT THIS DRIVER PROMISES: `delivered: true` means Resend accepted the message
  and returned an id. It does NOT mean the message reached an inbox — no API can
  promise that — but it does mean the failure is now downstream of us and
  visible in the Resend dashboard rather than silently nowhere.

  WHEN IT FAILS it falls back to the console driver's behaviour: return the link
  so an administrator can relay it by hand, and say plainly that it was not
  delivered. An outage at the provider should degrade the flow, not break it —
  a locked-out user with an admin who can paste a link is inconvenienced, a
  locked-out user with a 500 is stuck.
*/

const ENDPOINT = 'https://api.resend.com/emails'

/* Long enough for a slow provider, short enough that an admin clicking "invite"
   is not left staring at a spinner while a dead endpoint holds the socket. */
const TIMEOUT_MS = 10_000

export class ResendMailer implements Mailer {
  readonly name = 'resend'

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly replyTo?: string,
  ) {}

  async sendPasswordReset(to: { email: string; name: string }, token: string): Promise<DeliveryResult> {
    const link = resetLink(token)
    return this.send(to.email, passwordResetMessage(to.name, link), link, 'password reset')
  }

  async sendAccountInvitation(
    to: { email: string; name: string },
    token: string,
    invitedBy: string,
  ): Promise<DeliveryResult> {
    const link = setupLink(token)
    return this.send(to.email, invitationMessage(to.name, invitedBy, link), link, 'invitation')
  }

  private async send(email: string, message: Message, link: string, what: string): Promise<DeliveryResult> {
    /* The link is never logged on the success path. It IS the credential, and a
       server log is a far longer-lived, far more widely readable place than the
       recipient's inbox. */
    const failed = (why: string): DeliveryResult => {
      console.error(`[mail] ${what} to ${email} was NOT sent — ${why}. Link returned to the admin instead.`)
      return { delivered: false, link, driver: this.name }
    }

    const abort = AbortSignal.timeout(TIMEOUT_MS)

    let response: Response
    try {
      response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [email],
          subject: message.subject,
          html: message.html,
          text: message.text,
          ...(this.replyTo ? { reply_to: this.replyTo } : {}),
        }),
        signal: abort,
      })
    } catch (err) {
      return failed(err instanceof Error ? err.message : 'the request could not be made')
    }

    if (!response.ok) {
      /*
        Resend's errors are the ones an operator most needs spelled out: an
        unverified sending domain and a revoked key both arrive as a 4xx with a
        specific message, and "mail failed" would send someone digging through
        DNS for an hour over a typo'd key.
      */
      const detail = await response.text().catch(() => '')
      return failed(`Resend replied ${response.status}${detail ? ` — ${detail.slice(0, 400)}` : ''}`)
    }

    const body = await response.json().catch(() => null) as { id?: string } | null
    if (!body?.id) return failed('Resend accepted the request but returned no message id')

    console.log(`[mail] ${what} sent to ${email} (resend id ${body.id})`)

    /* Null, deliberately. The token is in the recipient's inbox now and has no
       business travelling back through an API response as well. */
    return { delivered: true, link: null, driver: this.name }
  }
}
