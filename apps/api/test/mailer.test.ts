import { afterEach, describe, expect, it, vi } from 'vitest'

// Without an SMTP relay the mailer used to print every email, invite and
// reset links included, to the server's output in production as well as in
// development. Those links are live sign-in tokens.

const reset = { to: 'someone@example.test', subject: 'Reset your password', text: 'https://app.example/reset-password?token=SECRET-TOKEN' }

async function mailerIn(env: 'production' | 'development') {
  vi.resetModules()
  vi.stubEnv('NODE_ENV', env)
  vi.stubEnv('SMTP_HOST', '')
  return import('../src/auth/mailer.js')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('sending mail with no relay configured', () => {
  it('never prints the email in production', async () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { sendMail } = await mailerIn('production')
    expect(await sendMail(reset)).toEqual({ delivered: false })
    expect(out.mock.calls.flat().join(' ')).not.toContain('SECRET-TOKEN')
  })

  it('prints it in development, so the link can be followed', async () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { sendMail } = await mailerIn('development')
    expect(await sendMail(reset)).toEqual({ delivered: false })
    expect(out.mock.calls.flat().join(' ')).toContain('SECRET-TOKEN')
  })
})

// With a Resend key the email goes through Resend's API, not SMTP: the answer
// carries the id that Resend's delivery reports name, and the email log's own
// id rides along as a tag so a report can be matched to its row.
describe('sending mail through Resend', () => {
  async function resendMailer() {
    vi.resetModules()
    vi.stubEnv('RESEND_API_KEY', 're_test_key')
    return import('../src/auth/mailer.js')
  }

  it('posts the email with its log id and returns the id Resend gave it', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ id: 'resend-email-1' }), { status: 200 })
    })
    const { sendMail, mailProvider } = await resendMailer()
    expect(mailProvider).toBe('resend')
    const out = await sendMail({ to: 'someone@example.test', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>', ref: 'a0000000-0000-0000-0000-00000000000a' })
    expect(out).toEqual({ delivered: true, messageId: 'resend-email-1' })
    expect(calls[0].url).toBe('https://api.resend.com/emails')
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer re_test_key')
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      to: ['someone@example.test'], subject: 'Hello', text: 'Hi', html: '<p>Hi</p>',
      tags: [{ name: 'ac_email_id', value: 'a0000000-0000-0000-0000-00000000000a' }],
    })
    vi.unstubAllGlobals()
  })

  it('reports Resend\'s own reason when it refuses the email', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ statusCode: 403, name: 'validation_error', message: 'The example.test domain is not verified.' }), { status: 403 }))
    const { sendMail } = await resendMailer()
    expect(await sendMail(reset)).toEqual({ delivered: false, error: 'The example.test domain is not verified.' })
    vi.unstubAllGlobals()
  })
})
