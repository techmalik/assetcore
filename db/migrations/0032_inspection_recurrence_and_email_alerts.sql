-- ============================================================================
-- 0032_inspection_recurrence_and_email_alerts
--
-- Three things a client's first acceptance test asked of the product and it
-- could not do:
--
--   1. An inspection that repeats. PM has schedules; an inspection was a
--      one-off, so "inspect this every quarter" meant somebody remembering to
--      raise the next one. repeat_frequency makes completing an inspection
--      schedule its successor (the API does the insert; see inspections.ts).
--
--   2. Inspection reminders. PM tasks have "due soon" and "overdue" notices
--      (notify_pm_due, mark_overdue_pm_tasks). Inspections had neither: an
--      inspector was told once, at assignment, and never again.
--      notify_inspections_due() is the same pair for inspections.
--
--   3. Email. notification_preferences.email has been stored since 0001 and
--      the Preferences screen has had an Email switch per kind, but nothing
--      ever sent one. Each notification now carries an email_state; a job in
--      the API (notificationMailer.ts) sends the pending ones.
--
-- Additive only: new nullable columns, new functions, one replaced function
-- (notify_users) with the same signature.
-- ============================================================================

-- ── 1. Repeating inspections ────────────────────────────────────────────────
alter table public.inspections
  add column if not exists repeat_frequency text,
  add column if not exists repeated_from uuid references public.inspections(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inspections_repeat_frequency_check') then
    alter table public.inspections add constraint inspections_repeat_frequency_check
      check (repeat_frequency is null or repeat_frequency in ('daily','weekly','monthly','quarterly','semi_annual','annual'));
  end if;
end $$;

-- One successor per inspection, however many times "complete" is pressed.
create unique index if not exists inspections_repeated_from_uidx
  on public.inspections (repeated_from) where repeated_from is not null;

comment on column public.inspections.repeat_frequency is
  'When set, completing this inspection schedules the next one this far ahead (inspections.ts).';

-- The step a frequency stands for. Shared by the API so SQL and TypeScript
-- cannot disagree about what "quarterly" means.
create or replace function public.frequency_interval(p_frequency text)
returns interval
language sql
immutable
as $$
  select case p_frequency
    when 'daily'       then interval '1 day'
    when 'weekly'      then interval '1 week'
    when 'monthly'     then interval '1 month'
    when 'quarterly'   then interval '3 months'
    when 'semi_annual' then interval '6 months'
    when 'annual'      then interval '1 year'
  end
$$;

grant execute on function public.frequency_interval(text) to assetcore_app;

-- ── 3a. Email state on a notification ───────────────────────────────────────
-- (Before notify_users below, which writes in_app.)
alter table public.notifications
  add column if not exists in_app boolean not null default true,
  add column if not exists email_state text,
  add column if not exists email_attempts int not null default 0,
  add column if not exists emailed_at timestamptz,
  add column if not exists email_error text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notifications_email_state_check') then
    alter table public.notifications add constraint notifications_email_state_check
      check (email_state is null or email_state in ('pending','sent','failed','skipped'));
  end if;
end $$;

create index if not exists notifications_email_pending_idx
  on public.notifications (created_at) where email_state = 'pending';

comment on column public.notifications.in_app is
  'False when the user switched this kind off in the app but left email on: the row exists only to be emailed and is not listed.';
comment on column public.notifications.email_state is
  'null = not for email; pending = waiting for the mail job; sent; failed (gave up after retries); skipped (no relay configured, user inactive, or too old).';

-- Kinds that are emailed unless the user says otherwise: the ones addressed to
-- one person about work that is theirs, and the ones about a date being
-- missed. Chatter (status changes, comments, completions, uploads) stays in
-- the app unless switched on. Mirrored by NOTIFICATION_EMAIL_DEFAULT_KINDS in
-- packages/domain, which the Preferences screen reads.
create or replace function public.notification_email_default(p_kind text)
returns boolean
language sql
immutable
as $$
  select p_kind in (
    'wo_assigned', 'pm_assigned', 'inspection_assigned',
    'pm_due', 'pm_overdue',
    'inspection_reminder', 'inspection_overdue',
    'inspection_due', 'maintenance_due',
    'licence_expiry'
  )
$$;

grant execute on function public.notification_email_default(text) to assetcore_app;

-- Every producer inserts into notifications its own way (notify_users, the
-- work-order trigger, the licence and stock jobs, the escalation runner), so
-- the email decision is made here, once, as the row arrives. Security definer
-- because the inserting session is usually a different user and cannot read
-- the recipient's preferences under RLS.
create or replace function public.notifications_set_email_state()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email boolean;
begin
  if new.email_state is not null then
    return new;
  end if;
  select np.email into v_email
  from public.notification_preferences np
  where np.org_id = new.org_id and np.user_id = new.user_id and np.kind = new.kind;
  if v_email is null then
    v_email := public.notification_email_default(new.kind);
  end if;
  if v_email then
    new.email_state := 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_set_email_state on public.notifications;
create trigger notifications_set_email_state
  before insert on public.notifications
  for each row execute function public.notifications_set_email_state();

-- notify_users (from 0017): same signature. A user who turned a kind off in
-- the app but left its email on used to get nothing, because the row was
-- never written. It is written now, marked in_app = false, so the mail job
-- has something to send and the bell does not show it.
create or replace function public.notify_users(
  p_org_id uuid,
  p_user_ids uuid[],
  p_actor uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_entity_type text,
  p_entity_id uuid,
  p_dedupe_prefix text default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid;
  v_in_app   boolean;
  v_email    boolean;
  v_inserted int;
  v_count    int := 0;
begin
  if current_org_id() is not null and p_org_id is distinct from current_org_id() then
    return 0;
  end if;

  for v_uid in
    select distinct u from unnest(coalesce(p_user_ids, '{}')) u
    where u is not null and (p_actor is null or u <> p_actor)
  loop
    v_in_app := null; v_email := null;
    select np.in_app, np.email into v_in_app, v_email
    from public.notification_preferences np
    where np.org_id = p_org_id and np.user_id = v_uid and np.kind = p_kind;
    if v_in_app is null then v_in_app := true; end if; -- no row = default on
    if v_email is null then v_email := public.notification_email_default(p_kind); end if;
    if not v_in_app and not v_email then continue; end if;

    insert into public.notifications (org_id, user_id, actor_id, kind, title, body, entity_type, entity_id, dedupe_key, in_app)
    values (
      p_org_id, v_uid, p_actor, p_kind, p_title, p_body, p_entity_type, p_entity_id,
      case when p_dedupe_prefix is null then null else p_dedupe_prefix || ':' || v_uid end,
      v_in_app
    )
    on conflict (org_id, dedupe_key) where dedupe_key is not null do nothing;
    get diagnostics v_inserted = row_count;
    v_count := v_count + v_inserted;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.notify_users(uuid, uuid[], uuid, text, text, text, text, uuid, text) to assetcore_app;

-- ── 2. Inspection reminders ─────────────────────────────────────────────────
-- Run daily by the API (jobs.ts). Two notices per inspection at most, each
-- deduplicated on the inspection: one in the week before it is due, one once
-- the date has passed. An overdue inspection with nobody on it goes to the
-- people who can put somebody on it.
create or replace function public.notify_inspections_due(p_org_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ins   record;
  v_count int := 0;
begin
  for v_ins in
    select i.id, i.org_id, i.site_id, i.title, i.scheduled_date, i.inspector_id
    from public.inspections i
    where i.status <> 'completed'
      and i.scheduled_date <= current_date + 7
      and (p_org_id is null or i.org_id = p_org_id)
      -- 0027: no reminders for work nobody can do.
      and not public.is_work_suspended(i.site_id, i.asset_id)
  loop
    if v_ins.scheduled_date >= current_date then
      if v_ins.inspector_id is not null then
        v_count := v_count + public.notify_users(
          v_ins.org_id, array[v_ins.inspector_id], null,
          'inspection_reminder', 'Inspection due soon: ' || v_ins.title,
          'Scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || '.',
          'inspection', v_ins.id, 'inspection_reminder:' || v_ins.id
        );
      end if;
    elsif v_ins.inspector_id is not null then
      v_count := v_count + public.notify_users(
        v_ins.org_id, array[v_ins.inspector_id], null,
        'inspection_overdue', 'Inspection overdue: ' || v_ins.title,
        'Was scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || ' — please carry it out or reschedule.',
        'inspection', v_ins.id, 'inspection_overdue:' || v_ins.id
      );
    else
      v_count := v_count + public.notify_role_holders(
        v_ins.org_id, v_ins.site_id, array['owner','admin','manager','hse_officer'], null,
        'inspection_overdue', 'Inspection overdue and unassigned: ' || v_ins.title,
        'Was scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || '. Nobody is assigned to it.',
        'inspection', v_ins.id, 'inspection_overdue:' || v_ins.id
      );
    end if;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.notify_inspections_due(uuid) to assetcore_app;
