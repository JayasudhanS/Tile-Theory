import { LIFETIME_MS, type TokenKind } from '../resetTokens.js'

/*
  What an invitation and a recovery message actually look like.

  Kept apart from the driver on purpose: the wording and the markup are the part
  most likely to be revised, and they have nothing to do with which provider
  carries the bytes. Swapping Resend for SES should not touch this file, and
  rewording a subject line should not touch that one.

  EMAIL IS NOT THE WEB. Tables and inline styles, not flexbox and stylesheets —
  Outlook renders with Word's engine and drops most of what a browser honours.
  The dark forest-and-gold palette the app wears is deliberately NOT reproduced
  here: dark backgrounds are inverted or mangled by several major clients, and a
  broken-looking recovery mail reads as phishing at exactly the moment a user is
  deciding whether to trust the link. Restrained and legible wins.

  Every message ships a plain-text alternative. Some clients show it, some
  users prefer it, and spam filters treat its absence as a signal.
*/

/** "1 hour" / "7 days" — from the same constant the token itself is issued with. */
function lifetimeWords(kind: TokenKind): string {
  const ms = LIFETIME_MS[kind]
  const hours = ms / (60 * 60 * 1000)
  if (hours < 24) return hours === 1 ? '1 hour' : `${hours} hours`
  const days = hours / 24
  return days === 1 ? '1 day' : `${days} days`
}

export interface Message {
  subject: string
  html: string
  text: string
}

/*
  Anything interpolated into HTML is escaped.

  A display name comes from an admin typing into a form, so it is not hostile by
  default — but it is also not markup, and a name containing an angle bracket
  should appear as an angle bracket rather than silently breaking the layout.
*/
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const BODY_STYLE = 'margin:0;padding:0;background:#f4f3f0;'
const CARD_STYLE = 'background:#ffffff;border-radius:12px;padding:36px 34px;'
const TEXT_STYLE = 'font-family:Georgia,"Times New Roman",serif;font-size:15px;line-height:1.6;color:#2c322f;margin:0 0 16px;'
const MUTED_STYLE = 'font-family:Georgia,"Times New Roman",serif;font-size:13px;line-height:1.55;color:#6b7370;margin:0 0 10px;'
const BUTTON_STYLE = 'display:inline-block;background:#1e2a24;color:#f2eee4;text-decoration:none;font-family:Helvetica,Arial,sans-serif;font-size:14px;letter-spacing:.08em;text-transform:uppercase;padding:14px 30px;border-radius:6px;'

/*
  The shell every message sits in.

  The link is repeated as plain text under the button because a fair number of
  corporate clients strip or rewrite anchors, and a recipient who cannot click
  still has to be able to get in.
*/
function shell(parts: { heading: string; body: string; cta: string; link: string; footer: string }): string {
  /* Escaped for the same reason a name is: today every link is one hex token
     and one query parameter, but the first link that carries an '&' would
     otherwise be silently truncated by the HTML parser. */
  const href = esc(parts.link)
  return `<!doctype html>
<html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="${BODY_STYLE}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${BODY_STYLE}">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
            <tr>
              <td style="padding-bottom:18px;font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:.34em;color:#8a7d5a;">
                TILE THEORY
              </td>
            </tr>
            <tr>
              <td style="${CARD_STYLE}">
                <h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:23px;line-height:1.3;color:#1e2a24;margin:0 0 18px;">
                  ${parts.heading}
                </h1>
                ${parts.body}
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;">
                  <tr><td><a href="${href}" style="${BUTTON_STYLE}">${parts.cta}</a></td></tr>
                </table>
                <p style="${MUTED_STYLE}">Or paste this into your browser:</p>
                <p style="font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#6b7370;word-break:break-all;margin:0;">
                  ${href}
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 4px 0;font-family:Georgia,'Times New Roman',serif;font-size:12px;line-height:1.55;color:#8a8f8c;">
                ${parts.footer}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

export function invitationMessage(name: string, invitedBy: string, link: string): Message {
  const lifetime = lifetimeWords('setup')
  const first = name.trim().split(/\s+/)[0] || 'there'

  return {
    subject: 'Your Tile Theory account is ready',
    html: shell({
      heading: `${esc(first)}, your Tile Theory account is ready`,
      body:
        `<p style="${TEXT_STYLE}">${esc(invitedBy)} has created an account for you on Tile Theory, ` +
        `the showroom presentation app. Choose a password and it is yours.</p>`,
      cta: 'Choose a password',
      link,
      footer:
        `This invitation expires in ${lifetime}. If it lapses, ask ${esc(invitedBy)} to send another. ` +
        `If you were not expecting this, you can ignore it — the account cannot be used until a password is set.`,
    }),
    text: [
      `${first}, your Tile Theory account is ready.`,
      ``,
      `${invitedBy} has created an account for you on Tile Theory, the showroom presentation app.`,
      `Choose a password here:`,
      ``,
      link,
      ``,
      `This invitation expires in ${lifetime}.`,
      `If you were not expecting this, you can ignore it — the account cannot be used until a password is set.`,
    ].join('\n'),
  }
}

export function passwordResetMessage(name: string, link: string): Message {
  const lifetime = lifetimeWords('reset')
  const first = name.trim().split(/\s+/)[0] || 'there'

  return {
    subject: 'Reset your Tile Theory password',
    html: shell({
      heading: 'Reset your password',
      body:
        `<p style="${TEXT_STYLE}">${esc(first)}, someone asked to reset the password on your ` +
        `Tile Theory account. If that was you, set a new one now.</p>`,
      cta: 'Set a new password',
      link,
      footer:
        `This link works once and expires in ${lifetime}. If you did not ask for it, ` +
        `nothing has changed — your current password still works and you can ignore this message.`,
    }),
    text: [
      `${first}, someone asked to reset the password on your Tile Theory account.`,
      ``,
      `If that was you, set a new one here:`,
      ``,
      link,
      ``,
      `This link works once and expires in ${lifetime}.`,
      `If you did not ask for it, nothing has changed — your current password still works.`,
    ].join('\n'),
  }
}
