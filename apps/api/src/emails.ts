import { config } from './config.js'

// The words of the account emails, in one place: the first send and a later
// "send again" must read the same, and a resend issues a new link, so the
// text is built again around it rather than copied from the old email.

const origin = () => config.APP_ORIGIN.replace(/\/+$/, '')

type Who = { email: string; fullName?: string | null; orgName?: string | null; roleLabel?: string | null }

const where = (w: Who) => (w.orgName ? `${w.orgName} on AssetCore` : 'AssetCore')
const hello = (w: Who) => (w.fullName ? `Hello ${w.fullName},` : 'Hello,')
const asRole = (w: Who) => (w.roleLabel ? ` as ${w.roleLabel}` : '')

export const setPasswordLink = (token: string) => `${origin()}/reset-password?token=${token}`

/** The invitation. It is the whole of a new person's instructions, so it says
 * what they were added to, as what, and what to do in order. */
export function inviteEmail(w: Who, link: string) {
  return {
    subject: `You have been added to ${where(w)}`,
    text: [
      hello(w), '',
      `You have been added to ${where(w)}${asRole(w)}.`, '',
      'To get started:',
      `1. Choose your password: ${link}`,
      `2. Sign in at ${origin()} with this email address (${w.email}) and the password you chose.`,
      '3. Open Settings, Profile and check your name and phone number.', '',
      'You will then see the assets and work your role gives you access to.',
      'The link in step 1 works once and expires in 7 days. If it has expired, ask your administrator to send a new one.',
    ].join('\n'),
  }
}

/** Someone who already has an AssetCore account keeps their password, so
 * there is no link to send; they are told they were added. */
export function memberAddedEmail(w: Who) {
  return {
    subject: `You have been added to ${where(w)}`,
    text: [
      hello(w), '',
      `You have been added to ${where(w)}${asRole(w)}.`, '',
      `Sign in to AssetCore: ${origin()}`, '',
      'Use the email address and password you already use for AssetCore.',
    ].join('\n'),
  }
}

export function resetEmail(link: string, opts: { selfRequested?: boolean } = {}) {
  return {
    subject: 'Reset your AssetCore password',
    text: [
      'Hello,', '',
      'We received a request to reset the password for your AssetCore account.', '',
      `Reset your password: ${link}`, '',
      `This link works once and expires in 1 hour.${opts.selfRequested ? " If you didn't ask for this, you can ignore this email: your password stays the same." : ''}`,
    ].join('\n'),
  }
}
