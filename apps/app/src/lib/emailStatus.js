// What became of an email, in the words and colours used wherever one is
// shown: the Admin email log and the pending invites on Users & Roles.

const GREEN = { color: 'var(--sgt)', dot: 'var(--sg)' }
const AMBER = { color: 'var(--sat)', dot: 'var(--sa)' }
const RED = { color: 'var(--srt)', dot: 'var(--sr)' }
const GREY = { color: 'var(--n500)', dot: 'var(--n400)' }

export const EMAIL_STATUS = {
  queued: { label: 'Sending', hint: 'Being handed to the mail server.', ...GREY },
  sent: { label: 'Sent', hint: 'The mail server accepted it. No delivery report yet.', ...AMBER },
  deferred: { label: 'Delayed', hint: "The recipient's mail server asked to try again later.", ...AMBER },
  delivered: { label: 'Delivered', hint: "It reached the recipient's mail server.", ...GREEN },
  opened: { label: 'Opened', hint: 'The recipient opened it.', ...GREEN },
  bounced: { label: 'Bounced', hint: "The recipient's mail server refused it. Check the address.", ...RED },
  dropped: { label: 'Not sent', hint: 'The mail service would not send to this address.', ...RED },
  spam: { label: 'Marked as spam', hint: 'The recipient reported it as spam.', ...RED },
  failed: { label: 'Failed', hint: 'It never left this server.', ...RED },
}

export const EMAIL_KIND = {
  invite: 'Invitation',
  member_added: 'Added to organisation',
  password_reset: 'Password reset',
  alert: 'Alert',
  test: 'Test email',
}

export function emailStatus(status) {
  return EMAIL_STATUS[status] || { label: status || 'Unknown', hint: '', ...GREY }
}
