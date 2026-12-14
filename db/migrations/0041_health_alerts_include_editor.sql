-- ============================================================================
-- 0041: health threshold alerts reach the person whose edit caused them
-- ============================================================================
--
-- When an asset's health crosses the inspection threshold (default 50%) or the
-- maintenance threshold (default 30%), apply_asset_health() raises an
-- inspection or drafts a work order and notifies the owners, admins and
-- managers (and HSE officers or supervisors) of that site, by email as well
-- as in the app unless they have switched that kind off.
--
-- It passed the person who caused the recompute as the actor, and
-- notify_users() leaves the actor out. That suits "you commented on this":
-- nobody needs telling about their own comment. It does not suit these
-- alerts. Since health follows the maintenance dates again, an admin who
-- updates an asset's dates is often the one who tips it over a threshold, and
-- was then the one admin who never heard about the inspection or work order
-- the system raised as a result.
--
-- So the notifications here are sent with no actor and reach every eligible
-- role holder, the editor included. The asset activity entries still record
-- who it was. Everything else is unchanged from 0027.

create or replace function public.apply_asset_health(p_asset_id uuid, p_new_health int, p_actor uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asset     record;
  v_threshold int;
  v_maint     int;
  v_new       int := greatest(0, least(100, p_new_health));
  v_ref       text;
  v_insp_id   uuid;
  v_wo_id     uuid;
begin
  select a.id, a.org_id, a.name, a.site_id, a.health_score, a.assigned_operator_id,
         coalesce((o.settings->'health'->>'inspectionThreshold')::int, 50) as insp_threshold,
         coalesce((o.settings->'health'->>'maintenanceThreshold')::int, 30) as maint_threshold
  into v_asset
  from public.assets a
  join public.organizations o on o.id = a.org_id
  where a.id = p_asset_id and a.deleted_at is null
  for update of a;

  if not found then
    return;
  end if;

  -- 0027: a shut-down site raises nothing. Returning before the score is
  -- stored, not just before the inserts, matters: storing it would record the
  -- crossing as already passed, and a site reopened with the asset still in
  -- poor condition would then never raise the inspection it needs.
  if public.is_work_suspended(v_asset.site_id, v_asset.id) then
    return;
  end if;

  v_threshold := v_asset.insp_threshold;
  v_maint     := v_asset.maint_threshold;

  -- Inspection: crossing down through the configurable threshold. The
  -- notification now lives inside the dedupe guard alongside the inspection
  -- insert — one alert per inspection actually raised, rather than one per
  -- crossing regardless of whether anything was created.
  if coalesce(v_asset.health_score, 100) > v_threshold and v_new <= v_threshold then
    if not exists (
      select 1 from public.inspections i
      where i.asset_id = v_asset.id and i.status in ('scheduled', 'due', 'in_progress')
        and i.title like 'Auto:%'
    ) then
      insert into public.inspections (org_id, site_id, asset_id, kind, title, status, scheduled_date)
      values (v_asset.org_id, v_asset.site_id, v_asset.id, 'condition',
              'Auto: health at ' || v_new || '% — condition inspection required',
              'due', current_date + 7)
      returning id into v_insp_id;

      perform public.notify_role_holders(
        v_asset.org_id, v_asset.site_id,
        array['owner', 'admin', 'manager', 'hse_officer'], null,
        'inspection_due', 'Inspection due: ' || v_asset.name,
        'Health has fallen to ' || v_new || '%. A condition inspection has been raised.',
        'asset', v_asset.id, 'inspection_due:' || v_insp_id
      );

      if v_asset.assigned_operator_id is not null then
        perform public.notify_users(
          v_asset.org_id, array[v_asset.assigned_operator_id], null,
          'inspection_due', 'Inspection due: ' || v_asset.name,
          'Health has fallen to ' || v_new || '%. A condition inspection has been raised.',
          'asset', v_asset.id, 'inspection_due:' || v_insp_id
        );
      end if;

      insert into public.asset_activity (org_id, asset_id, user_id, kind, body)
      values (v_asset.org_id, v_asset.id, p_actor, 'alert',
              'Inspection alert: health fell to ' || v_new || '% (threshold ' || v_threshold || '%).');
    end if;
  end if;

  -- Maintenance alert + auto work order. Both the notification and the
  -- activity entry are inside the dedupe guard now, so the body's claim that
  -- a work order has been drafted is always true.
  if coalesce(v_asset.health_score, 100) > v_maint and v_new <= v_maint then
    if not exists (
      select 1 from public.work_orders w
      where w.asset_id = v_asset.id and w.deleted_at is null and w.status <> 'closed'
        and w.type = 'corrective' and w.title like 'Auto:%'
    ) then
      v_ref := public.next_wo_ref(v_asset.org_id);

      insert into public.work_orders (org_id, site_id, asset_id, ref, title, description, type, status, priority)
      values (v_asset.org_id, v_asset.site_id, v_asset.id, v_ref,
              'Auto: health critical — ' || v_asset.name,
              'Auto-drafted because asset health fell to ' || v_new || '%. Review and approve.',
              'corrective', 'draft', 'high')
      returning id into v_wo_id;

      perform public.notify_role_holders(
        v_asset.org_id, v_asset.site_id,
        array['owner', 'admin', 'manager', 'supervisor'], null,
        'maintenance_due', 'Maintenance required: ' || v_asset.name,
        'Health critical at ' || v_new || '%. Work order ' || v_ref || ' has been drafted for approval.',
        'asset', v_asset.id, 'maintenance_due:' || v_wo_id
      );

      insert into public.asset_activity (org_id, asset_id, user_id, kind, body)
      values (v_asset.org_id, v_asset.id, p_actor, 'alert',
              'Maintenance alert: health fell to ' || v_new || '%. Work order ' || v_ref || ' auto-drafted.');
    end if;
  end if;

  update public.assets set health_score = v_new where id = v_asset.id;
end;
$$;

grant execute on function public.apply_asset_health(uuid, int, uuid) to assetcore_app;
