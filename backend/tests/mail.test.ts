import { describe, it, expect, vi, afterEach } from 'vitest'
import { ResendMailer } from '../src/auth/email/resend.js'
import { invitationMessage, passwordResetMessage } from '../src/auth/email/templates.js'

/*
  The mail driver, without sending any mail.

  `fetch` is stubbed throughout. A test that actually posted to Resend would
  burn quota, depend on the network to pass, and — worst — would put real
  recovery links in real inboxes every time someone ran the suite.

  What matters here is not the happy path. It is that a FAILURE is reported as a
  failure: the whole point of the DeliveryResult contract is that an admin is
  never told "invitation sent" when nothing was sent, because that leaves a
  locked-out user waiting for a message that does not exist.
*/

const to = { email: 'owner@example.com', name: 'Priya Raman' }

afterEach(() => { vi.unstubAllGlobals() })

function stubFetch(impl: (url: string, init: RequestInit) => unknown) {
  const spy = vi.fn(impl as never)
  vi.stubGlobal('fetch', spy)
  return spy
}

const ok = (id = 'msg_123') => ({
  ok: true,
  status: 200,
  json: async () => ({ id }),
  text: async () => JSON.stringify({ id }),
})

describe('resend driver — delivery', () => {
  it('reports delivered and withholds the link when Resend accepts it', async () => {
    stubFetch(() => ok())
    const mailer = new ResendMailer('re_test', 'Tile Theory <hello@example.com>')

    const result = await mailer.sendPasswordReset(to, 'secret-token')

    expect(result.delivered).toBe(true)
    expect(result.driver).toBe('resend')
    /*
      Null is the point, not an omission. The token is in the recipient's inbox;
      handing it back through the API response as well would put a working
      credential in a place the recipient does not control.
    */
    expect(result.link).toBeNull()
  })

  it('sends what Resend expects', async () => {
    const spy = stubFetch(() => ok())
    const mailer = new ResendMailer('re_test', 'Tile Theory <hello@example.com>', 'showroom@example.com')

    await mailer.sendAccountInvitation(to, 'secret-token', 'Anita')

    const [url, init] = spy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test')

    const body = JSON.parse(init.body as string)
    expect(body.from).toBe('Tile Theory <hello@example.com>')
    expect(body.to).toEqual(['owner@example.com'])
    expect(body.reply_to).toBe('showroom@example.com')
    /* Both parts, always — a missing text alternative is a spam signal. */
    expect(body.html).toContain('secret-token')
    expect(body.text).toContain('secret-token')
  })

  it('omits reply_to entirely when none is configured', async () => {
    const spy = stubFetch(() => ok())
    await new ResendMailer('re_test', 'hello@example.com').sendPasswordReset(to, 't')

    const body = JSON.parse((spy.mock.calls[0] as [string, RequestInit])[1].body as string)
    /* Not null, not empty string — Resend rejects both. Absent. */
    expect('reply_to' in body).toBe(false)
  })
})

describe('resend driver — failure is never dressed up as success', () => {
  it('hands the link back when Resend rejects the request', async () => {
    /* The real 403 from an unverified sending domain. */
    stubFetch(() => ({
      ok: false,
      status: 403,
      text: async () => '{"message":"You can only send testing emails to your own email address"}',
      json: async () => ({}),
    }))

    const result = await new ResendMailer('re_test', 'hello@example.com')
      .sendAccountInvitation(to, 'secret-token', 'Anita')

    expect(result.delivered).toBe(false)
    /* So an administrator can still relay it by hand rather than the user
       being stuck with no route in at all. */
    expect(result.link).toContain('secret-token')
    expect(result.link).toContain('#/setup')
  })

  it('survives the provider being unreachable', async () => {
    stubFetch(() => { throw new Error('getaddrinfo ENOTFOUND api.resend.com') })

    const result = await new ResendMailer('re_test', 'hello@example.com')
      .sendPasswordReset(to, 'secret-token')

    expect(result.delivered).toBe(false)
    expect(result.link).toContain('#/reset')
  })

  it('does not trust a 200 that carries no message id', async () => {
    stubFetch(() => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' }))

    const result = await new ResendMailer('re_test', 'hello@example.com')
      .sendPasswordReset(to, 'secret-token')

    expect(result.delivered).toBe(false)
    expect(result.link).not.toBeNull()
  })
})

describe('message content', () => {
  it('states the real expiry, taken from the token lifetimes', async () => {
    /* If someone changes LIFETIME_MS, the copy has to move with it — a mail
       promising "24 hours" over a link that dies in one is worse than silence. */
    expect(passwordResetMessage('Priya', 'https://x/#/reset?token=a').text).toContain('1 hour')
    expect(invitationMessage('Priya', 'Anita', 'https://x/#/setup?token=a').text).toContain('7 days')
  })

  it('escapes names into the HTML rather than through it', async () => {
    const message = invitationMessage('<script>alert(1)</script>', 'Anita', 'https://x/#/setup?token=a')
    expect(message.html).not.toContain('<script>')
    expect(message.html).toContain('&lt;script&gt;')
  })

  it('repeats the link as text for clients that strip anchors', async () => {
    const link = 'https://hybrid.example/#/reset?token=abc'
    const { html } = passwordResetMessage('Priya', link)
    /* Once in the button, once in the copyable line below it. */
    expect(html.split(link).length - 1).toBeGreaterThanOrEqual(2)
  })

  it('greets someone with no name without saying "undefined"', async () => {
    expect(passwordResetMessage('', 'https://x/#/reset?token=a').text).toContain('there,')
  })
})
