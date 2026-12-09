-- ============================================================================
-- 0037_email_log
-- Owner review: "a log of all the emails sent out, and if they are delivered,
-- opened, bounced, failed to deliver etc. and a button to resend", and "let me
-- see the status of the email sent for pending invites."
--
-- Until now an email left no trace once it was handed to the mail relay: an
-- admin who invited someone could not tell whether the invitation was accepted
-- by the relay, reached the mailbox, was opened, or bounced.
--
-- One row per email the API tries to send. The API writes the row before it
-- talks to the relay and updates it with the outcome. The relay (SendGrid)
-- then reports what happened next, through its event webhook, and the same
-- row moves on:
--
--   queued     written, not yet handed to the relay
--   sent       the relay accepted it
--   deferred   the receiving server asked the relay to try again later
--   delivered  the receiving server accepted it
--   opened     the recipient opened it (or clicked a link in it)
--   bounced    the receiving server refused it
--   dropped    the relay refused to send it (bad address, earlier bounce)
--   spam       the recipient marked it as spam
--   failed     it never left: no relay configured, or the relay refused it
--
-- body_text is kept so an email can be read and sent again. Invite and reset
-- links are live sign-in tokens, so the API removes the token before it stores
-- the text; sending one of those again issues a fresh link.
--
-- Rows are written and updated by the API on its owner connection (the sender
-- is often a cron job or a sign-in screen with no organisation context), so
-- assetcore_app only ever reads, and only its own organisation's rows.
-- Idempotent.
-- ============================================================================

create table if not exists public.email_log (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid references public.organizations(id) on delete cascade,
  kind             text not null check (kind in ('invite', 'member_added', 'password_reset', 'alert', 'test')),
  to_email         text not null,
  user_id          uuid references public.users(id) on delete set null,
  subject          text not null,
  body_text        text,
  status           text not null default 'queued'
                     check (status in ('queued', 'sent', 'deferred', 'delivered', 'opened', 'bounced', 'dropped', 'spam', 'failed')),
  error            text,
  provider_message_id text,
  notification_id  uuid references public.notifications(id) on delete set null,
  triggered_by     uuid references public.users(id) on delete set null,
  resent_from      uuid references public.email_log(id) on delete set null,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  delivered_at     timestamptz,
  opened_at        timestamptz,
  open_count       int not null default 0,
  last_event       text,
  last_event_at    timestamptz
);

create index if not exists email_log_org_created_idx on public.email_log (org_id, created_at desc, id desc);
-- The Users screen asks for each pending invite's latest email.
create index if not exists email_log_user_kind_idx on public.email_log (user_id, kind, created_at desc);

alter table public.email_log enable row level security;

drop policy if exists email_log_select on public.email_log;
create policy email_log_select on public.email_log for select
  using (org_id = current_org_id());

grant select on public.email_log to assetcore_app;
