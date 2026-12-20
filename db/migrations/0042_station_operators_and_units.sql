-- 0042: station operators and units (NGML review, notes 4, 9 and 10).
--
-- Inspection and maintenance notices used to reach one person: whoever the
-- job was assigned to. NGML asked for the station operator and the unit that
-- looks after the equipment to be told as well. Two facts were missing to do
-- that, and this adds them:
--
--   sites.operator_ids         the station operators of a site, one or more
--   memberships.discipline_ids the categories (units) a person belongs to
--
-- site_watchers() turns a site and an asset into the people to tell: the
-- site's operators, the asset's own assigned operator, and the members of the
-- asset's category who can see that site. They are told when an inspection or
-- a maintenance task is raised, when it goes overdue, and when one is due
-- soon with nobody assigned. The assignee's own notices are unchanged.
--
-- Idempotent: safe to run twice.

alter table public.sites
  add column if not exists operator_ids uuid[] not null default '{}';

alter table public.memberships
  add column if not exists discipline_ids uuid[] not null default '{}';

create index if not exists memberships_discipline_ids_idx
  on public.memberships using gin (discipline_ids);

-- ── Who to tell about work at a site ─────────────────────────────────────────
create or replace function public.site_watchers(p_org_id uuid, p_site_id uuid, p_asset_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  with asset as (
    select a.id, a.site_id, a.assigned_operator_id, c.discipline_id
    from public.assets a
    left join public.asset_categories c on c.id = a.category_id
    where a.id = p_asset_id and a.org_id = p_org_id
  ),
  place as (
    select coalesce(p_site_id, (select site_id from asset)) as site_id
  ),
  people as (
    select unnest(s.operator_ids) as id
    from public.sites s, place
    where s.id = place.site_id and s.org_id = p_org_id
    union
    select assigned_operator_id from asset
    union
    -- The unit: members of the asset's category, where their access covers
    -- the site. The same scope test as notify_role_holders (0014).
    select m.user_id
    from asset, place, public.memberships m
    where m.org_id = p_org_id
      and asset.discipline_id is not null
      and asset.discipline_id = any(m.discipline_ids)
      and (
        (m.site_scope is null and m.location_scope is null)
        or place.site_id is null
        or place.site_id = any(coalesce(m.site_scope, '{}'))
        or exists (select 1 from public.sites s
                   where s.id = place.site_id and s.location_id = any(coalesce(m.location_scope, '{}')))
      )
  )
  select coalesce(array_agg(distinct p.id), '{}')
  from people p
  join public.memberships am on am.user_id = p.id and am.org_id = p_org_id and am.status = 'active'
  where p.id is not null
    and (current_org_id() is null or p_org_id = current_org_id());
$$;

grant execute on function public.site_watchers(uuid, uuid, uuid) to assetcore_app;

-- ── Told when the work is raised ─────────────────────────────────────────────
-- Triggers rather than a line in each place that creates one: tasks come from
-- the schedule generator, the API and the repeat on completion, and a new
-- source would otherwise have to remember. The assignee is left out; they get
-- their own "assigned to you".
create or replace function public.trg_pm_task_notify_watchers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.notify_users(
    new.org_id,
    array(select w from unnest(public.site_watchers(new.org_id, new.site_id, new.asset_id)) w
          where w is distinct from new.assignee_id),
    current_user_id(),
    'pm_scheduled', 'Maintenance task raised: ' || new.title,
    'Due ' || to_char(new.due_date, 'DD Mon YYYY') || '.',
    'pm_task', new.id, 'pm_scheduled:' || new.id
  );
  return new;
end;
$$;

drop trigger if exists pm_tasks_notify_watchers on public.pm_tasks;
create trigger pm_tasks_notify_watchers
  after insert on public.pm_tasks
  for each row execute function public.trg_pm_task_notify_watchers();

create or replace function public.trg_inspection_notify_watchers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'completed' then return new; end if;
  perform public.notify_users(
    new.org_id,
    array(select w from unnest(public.site_watchers(new.org_id, new.site_id, new.asset_id)) w
          where w is distinct from new.inspector_id),
    current_user_id(),
    'inspection_scheduled', 'Inspection scheduled: ' || new.title,
    'Scheduled for ' || to_char(new.scheduled_date, 'DD Mon YYYY') || '.',
    'inspection', new.id, 'inspection_scheduled:' || new.id
  );
  return new;
end;
$$;

drop trigger if exists inspections_notify_watchers on public.inspections;
create trigger inspections_notify_watchers
  after insert on public.inspections
  for each row execute function public.trg_inspection_notify_watchers();

-- ── Due soon ─────────────────────────────────────────────────────────────────
-- From 0027. The assignee is reminded as before. A task with nobody on it
-- used to remind nobody; it now reminds the operators and the unit.
create or replace function public.notify_pm_due(p_org_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task  record;
  v_count int := 0;
begin
  for v_task in
    select t.id, t.org_id, t.site_id, t.asset_id, t.title, t.due_date, t.assignee_id
    from public.pm_tasks t
    where t.status = 'pending'
      and t.due_date >= current_date
      and t.due_date <= current_date + 7
      and (p_org_id is null or t.org_id = p_org_id)
      -- 0027: no "due soon" for work nobody can do.
      and not public.is_work_suspended(t.site_id, t.asset_id)
  loop
    if v_task.assignee_id is not null then
      v_count := v_count + public.notify_users(
        v_task.org_id, array[v_task.assignee_id], null,
        'pm_due', 'PM task due soon: ' || v_task.title,
        'Due ' || to_char(v_task.due_date, 'DD Mon YYYY') || '.',
        'pm_task', v_task.id, 'pm_due:' || v_task.id
      );
    else
      v_count := v_count + public.notify_users(
        v_task.org_id, public.site_watchers(v_task.org_id, v_task.site_id, v_task.asset_id), null,
        'pm_due', 'PM task due soon and unassigned: ' || v_task.title,
        'Due ' || to_char(v_task.due_date, 'DD Mon YYYY') || '. Nobody is assigned to it.',
        'pm_task', v_task.id, 'pm_due:' || v_task.id
      );
    end if;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.notify_pm_due(uuid) to assetcore_app;

-- ── Overdue ──────────────────────────────────────────────────────────────────
-- From 0027. Overdue is the one everybody hears: the assignee, the operators
-- and the unit. An unassigned task used to go overdue in silence.
create or replace function public.mark_overdue_pm_tasks()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_task  record;
begin
  update public.pm_tasks
  set status = 'overdue', updated_at = now()
  where status = 'pending'
    and due_date < current_date
    -- 0027: work at a shut-down site is paused, not late.
    and not public.is_work_suspended(site_id, asset_id);

  get diagnostics v_count = row_count;

  for v_task in
    select t.id, t.org_id, t.site_id, t.asset_id, t.title, t.due_date, t.assignee_id
    from public.pm_tasks t
    where t.status = 'overdue'
      and t.updated_at >= now() - interval '1 minute'
  loop
    perform public.notify_users(
      v_task.org_id,
      v_task.assignee_id || public.site_watchers(v_task.org_id, v_task.site_id, v_task.asset_id),
      null,
      'pm_overdue', 'PM task overdue: ' || v_task.title,
      'Due ' || to_char(v_task.due_date, 'DD Mon YYYY')
        || case when v_task.assignee_id is null then '. Nobody is assigned to it.' else ' — please complete or reschedule.' end,
      'pm_task', v_task.id, 'pm_overdue:' || v_task.id
    );
  end loop;

  return v_count;
end;
$$;

grant execute on function public.mark_overdue_pm_tasks() to assetcore_app;

-- ── Inspections: due soon and overdue ────────────────────────────────────────
-- From 0032, with the operators and the unit added the same way.
create or replace function public.notify_inspections_due(p_org_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ins      record;
  v_watchers uuid[];
  v_count    int := 0;
begin
  for v_ins in
    select i.id, i.org_id, i.site_id, i.asset_id, i.title, i.scheduled_date, i.inspector_id
    from public.inspections i
    where i.status <> 'completed'
      and i.scheduled_date <= current_date + 7
      and (p_org_id is null or i.org_id = p_org_id)
      -- 0027: no reminders for work nobody can do.
      and not public.is_work_suspended(i.site_id, i.asset_id)
  loop
    v_watchers := public.site_watchers(v_ins.org_id, v_ins.site_id, v_ins.asset_id);
    if v_ins.scheduled_date >= current_date then
      if v_ins.inspector_id is not null then
        v_count := v_count + public.notify_users(
          v_ins.org_id, array[v_ins.inspector_id], null,
          'inspection_reminder', 'Inspection due soon: ' || v_ins.title,
          'Scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || '.',
          'inspection', v_ins.id, 'inspection_reminder:' || v_ins.id
        );
      else
        v_count := v_count + public.notify_users(
          v_ins.org_id, v_watchers, null,
          'inspection_reminder', 'Inspection due soon and unassigned: ' || v_ins.title,
          'Scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || '. Nobody is assigned to it.',
          'inspection', v_ins.id, 'inspection_reminder:' || v_ins.id
        );
      end if;
    elsif v_ins.inspector_id is not null then
      v_count := v_count + public.notify_users(
        v_ins.org_id, v_ins.inspector_id || v_watchers, null,
        'inspection_overdue', 'Inspection overdue: ' || v_ins.title,
        'Was scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || ' — please carry it out or reschedule.',
        'inspection', v_ins.id, 'inspection_overdue:' || v_ins.id
      );
    else
      -- The people who can put somebody on it first; the dedupe key then
      -- keeps a watcher who is also one of them to a single notice.
      v_count := v_count + public.notify_role_holders(
        v_ins.org_id, v_ins.site_id, array['owner','admin','manager','hse_officer'], null,
        'inspection_overdue', 'Inspection overdue and unassigned: ' || v_ins.title,
        'Was scheduled for ' || to_char(v_ins.scheduled_date, 'DD Mon YYYY') || '. Nobody is assigned to it.',
        'inspection', v_ins.id, 'inspection_overdue:' || v_ins.id
      );
      v_count := v_count + public.notify_users(
        v_ins.org_id, v_watchers, null,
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
