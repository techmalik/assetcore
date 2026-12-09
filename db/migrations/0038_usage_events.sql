-- ============================================================================
-- 0038_usage_events
-- Owner review: "does the activity log that the admin sees track activities of
-- users? i want to know what they do. for improvement."
--
-- The audit log (audit_log) records what people change and when they sign in.
-- It says nothing about how the app is used: which pages are opened and for
-- how long, what people search for, which buttons they press, and where they
-- are shown an error. This table holds that.
--
-- It is kept apart from audit_log on purpose. The audit log is the permanent
-- record of changes and must stay small and exact. Usage is high-volume,
-- approximate, and only useful while recent: the API deletes rows older than
-- 90 days every night (apps/api/src/jobs.ts).
--
--   page_view  a page was open; duration_ms is how long, written on leaving
--   click      a button, link or tab was pressed; label is its text
--   search     a search box was used; label is what was typed
--   error      the app showed an error message; label is the message
--
-- path is the page it happened on. Only labels the person could already see
-- are stored: no field contents other than search text, and never a password.
--
-- A member may write only their own events for their own organisation. Reading
-- is by organisation here and limited to people who manage users in the API.
-- Idempotent.
-- ============================================================================

create table if not exists public.usage_events (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations(id) on delete cascade,
  user_id     uuid not null references public.users(id) on delete cascade,
  session_id  text,
  kind        text not null check (kind in ('page_view', 'click', 'search', 'error')),
  path        text not null,
  label       text,
  duration_ms int,
  created_at  timestamptz not null default now()
);

create index if not exists usage_events_org_created_idx on public.usage_events (org_id, created_at desc);
create index if not exists usage_events_org_user_idx on public.usage_events (org_id, user_id, created_at desc);

alter table public.usage_events enable row level security;

drop policy if exists usage_events_select on public.usage_events;
create policy usage_events_select on public.usage_events for select
  using (org_id = current_org_id());

drop policy if exists usage_events_insert on public.usage_events;
create policy usage_events_insert on public.usage_events for insert
  with check (org_id = current_org_id() and user_id = current_user_id());

grant select, insert on public.usage_events to assetcore_app;
