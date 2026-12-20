-- ============================================================================
-- 0041_categories_types_and_maintenance_frequency
-- NGML review, notes 1, 3, 11 and 13.
--
-- 1. Categories above asset types
--    NGML sorts its register by the unit that looks after an asset:
--    Electrical, Mechanical, Instruments, Civil, Safety, Audit. What the app
--    called a "category" (Valve, Compressor, Metering Station) is what they
--    call an asset TYPE, and each type belongs to one of those units.
--
--    The existing table keeps its name. asset_categories is read in forty
--    places (depreciation defaults, health, imports, exports) and renaming it
--    would touch all of them for a word the user never sees. So:
--
--      asset_disciplines  — NEW. Shown as "Category".
--      asset_categories   — unchanged. Shown as "Asset Type". Gains
--                           discipline_id, the Category it belongs to.
--
--    An asset still stores only its type; its Category is its type's. A type
--    with no Category is offered under every Category, so nothing breaks for
--    types that predate this.
--
-- 2. Maintenance frequency on the asset
--    Add Asset asked for a typed-in next maintenance date only. NGML want to
--    say Monthly / Quarterly / Half-yearly / Yearly. The asset keeps the
--    choice, and the API keeps one recurring schedule per asset in step with
--    it (pm_schedules.from_asset marks that schedule, so editing the frequency
--    updates it rather than adding a second).
--
-- Idempotent.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Categories (disciplines)
-- ----------------------------------------------------------------------------
create table if not exists public.asset_disciplines (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.organizations(id) on delete cascade,
  name       text not null,
  code       text,
  created_at timestamptz not null default now()
);
create index if not exists asset_disciplines_org_idx on public.asset_disciplines (org_id);
-- One name per organisation, however it is typed.
create unique index if not exists asset_disciplines_org_name_uidx
  on public.asset_disciplines (org_id, lower(btrim(name)));

alter table public.asset_disciplines enable row level security;
drop policy if exists asset_disciplines_all on public.asset_disciplines;
create policy asset_disciplines_all on public.asset_disciplines for all
  using (org_id = current_org_id()) with check (org_id = current_org_id());
grant select, insert, update, delete on public.asset_disciplines to assetcore_app;

alter table public.asset_categories
  add column if not exists discipline_id uuid references public.asset_disciplines(id) on delete set null;
create index if not exists asset_categories_discipline_idx on public.asset_categories (discipline_id);

-- The six units NGML named. Every organisation starts with them and can
-- rename, add or remove them under Admin, Categories.
create or replace function public.seed_default_disciplines(p_org_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.asset_disciplines (org_id, name, code)
  select p_org_id, v.name, v.code
  from (values
    ('Electrical', 'ELE'), ('Mechanical', 'MEC'), ('Instruments', 'INS'),
    ('Civil', 'CIV'), ('Safety', 'SAF'), ('Audit', 'AUD')
  ) as v(name, code)
  on conflict do nothing;
$$;

create or replace function public.trg_seed_default_disciplines()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_default_disciplines(new.id);
  return new;
end;
$$;

drop trigger if exists organizations_seed_disciplines on public.organizations;
create trigger organizations_seed_disciplines
  after insert on public.organizations
  for each row execute function public.trg_seed_default_disciplines();

-- Existing organisations, once: only those that have none yet, so an
-- organisation that later deletes "Audit" does not get it back on a re-run.
do $$
declare
  o record;
begin
  for o in
    select id from public.organizations org
    where not exists (select 1 from public.asset_disciplines d where d.org_id = org.id)
  loop
    perform public.seed_default_disciplines(o.id);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Maintenance frequency
-- ----------------------------------------------------------------------------
alter table public.assets add column if not exists maintenance_frequency text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'assets_maintenance_frequency_check') then
    alter table public.assets add constraint assets_maintenance_frequency_check
      check (maintenance_frequency is null or maintenance_frequency in ('monthly', 'quarterly', 'semi_annual', 'annual'));
  end if;
end $$;

-- The schedule the asset's own frequency keeps. At most one live per asset.
alter table public.pm_schedules add column if not exists from_asset boolean not null default false;
create unique index if not exists pm_schedules_from_asset_uidx
  on public.pm_schedules (asset_id) where from_asset and deleted_at is null;
