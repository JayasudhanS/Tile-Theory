import { type Mailer, type DeliveryResult, resetLink, setupLink } from './contract.js'

/*
  The development driver.

  It logs that a link was CREATED and where it points, but never the token by
  itself and never a password. The link is unavoidably sensitive — it is the
  credential — so this driver is only appropriate while an administrator is the
  one relaying it.

  It reports `delivered: false`, which is the truth. Reporting "invitation sent"
  when nothing was sent is worse than reporting nothing: an administrator would
  sit waiting for a message that never existed, and the user would be locked out
  with no signal that anything was wrong.
*/
export class ConsoleMailer implements Mailer {
  readonly name = 'console'

  async sendPasswordReset(to: { email: string; name: string }, token: string): Promise<DeliveryResult> {
    const link = resetLink(token)
    console.log(`[mail] password reset for ${to.email} — no provider configured; link returned to the admin`)
    return { delivered: false, link, driver: this.name }
  }

  async sendAccountInvitation(to: { email: string; name: string }, token: string, invitedBy: string): Promise<DeliveryResult> {
    const link = setupLink(token)
    console.log(`[mail] invitation for ${to.email} (by ${invitedBy}) — no provider configured; link returned to the admin`)
    return { delivered: false, link, driver: this.name }
  }
}
