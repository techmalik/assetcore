-- 0044: site notices go to the site's own people, not to a unit.
--
-- 0042 read NGML's "the station operator and the unit" as the Category that
-- looks after the asset, and gave people Categories to be told through. NGML
-- did not ask for that: the unit is the people at the station. So a person no
-- longer has Categories, and site_watchers() tells:
--
--   the site's station operators,
--   the asset's own assigned operator,
--   and the site's staff: active members whose access names that site.
--
-- Someone with access to every site, or to a whole location, is not staff of
-- one site and is not told on that ground; name them a station operator if
-- they should be. Categories stay on asset types, where they group the types
-- and filter the reports.
--
-- Idempotent: safe to run twice.

create or replace function public.site_watchers(p_org_id uuid, p_site_id uuid, p_asset_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  with asset as (
    select a.id, a.site_id, a.assigned_operator_id
    from public.assets a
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
    -- The site's staff: members whose access is set to this site by name.
    select m.user_id
    from place, public.memberships m
    where m.org_id = p_org_id
      and place.site_id = any(coalesce(m.site_scope, '{}'))
  )
  select coalesce(array_agg(distinct p.id), '{}')
  from people p
  join public.memberships am on am.user_id = p.id and am.org_id = p_org_id and am.status = 'active'
  where p.id is not null
    and (current_org_id() is null or p_org_id = current_org_id());
$$;

grant execute on function public.site_watchers(uuid, uuid, uuid) to assetcore_app;

drop index if exists public.memberships_discipline_ids_idx;
alter table public.memberships drop column if exists discipline_ids;
