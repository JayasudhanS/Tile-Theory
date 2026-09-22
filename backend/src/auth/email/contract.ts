import { APP_URL } from '../../config.js'

/*
  What every mail driver has to satisfy, and where the links point.

  Separated from the factory in mailer.ts so a driver can import the contract
  without importing the thing that constructs drivers — otherwise every new
  provider adds a cycle between the two files, and the order module
  initialisation happens to run in becomes load-bearing.
*/

export interface DeliveryResult {
  /** True only when a provider actually accepted the message for delivery. */
  delivered: boolean
  /**
   * The link, returned when it could NOT be delivered, so an administrator can
   * pass it on by hand. Null once a real provider is carrying it — at that
   * point the token belongs in the recipient's inbox and nowhere else.
   */
  link: string | null
  /** Which driver handled it, for the admin UI to word its result honestly. */
  driver: string
}

export interface Mailer {
  readonly name: string
  sendPasswordReset(to: { email: string; name: string }, token: string): Promise<DeliveryResult>
  sendAccountInvitation(to: { email: string; name: string }, token: string, invitedBy: string): Promise<DeliveryResult>
}

/*
  Where the token is redeemed. HashRouter, so the path lives after the '#' —
  getting this wrong produces a link that loads the app and silently drops the
  token, which looks like an expired link and is impossible to diagnose from
  the outside.
*/
export function resetLink(token: string): string {
  return `${APP_URL}/#/reset?token=${encodeURIComponent(token)}`
}
export function setupLink(token: string): string {
  return `${APP_URL}/#/setup?token=${encodeURIComponent(token)}`
}
