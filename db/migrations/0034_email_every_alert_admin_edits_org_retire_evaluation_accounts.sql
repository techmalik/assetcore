-- ============================================================================
-- 0034: three decisions from the owner ahead of NGML's testing
-- ============================================================================

-- 1. Every kind of alert is emailed unless the person switches it off.
--    0032 emailed assignments and due/overdue notices only and kept status
--    changes, comments, approvals and the rest in the app. The owner wants
--    those emailed as well. A saved preference still wins: this is only the
--    answer for someone who has never touched the switch.
create or replace function public.notification_email_default(p_kind text)
returns boolean
language sql
immutable
as $$
  select true
$$;

-- 2. An Admin may edit the organisation's name, region and currency.
--    The policy let the owner alone do it, while the Settings page offered the
--    form to Admins and Managers, whose saves were then refused. Managers stay
--    out: the organisation's identity and its book currency are governance.
drop policy if exists org_update on public.organizations;
create policy org_update on public.organizations for update
  using (id = current_org_id() and current_role_key() in ('owner', 'admin'))
  with check (id = current_org_id() and current_role_key() in ('owner', 'admin'));

-- 3. Retire the two evaluation accounts 0019 created (paul.o@ngml.com and
--    hayatu.s@ngml.com). Their password was written in the repository. The
--    owner now runs a single admin account and adds testers by invitation.
--
--    Disabled, not deleted: their names stay on the audit entries and records
--    they touched, and either can be re-enabled from Admin, Users & Roles.
--    Skipped for an organisation where they are the only active owners, so
--    this can never leave an organisation with nobody able to administer it;
--    0033 still makes them choose a new password in that case.
with eval as (
  select id from public.users where email in ('paul.o@ngml.com', 'hayatu.s@ngml.com')
),
stranded as (
  -- organisations whose every active owner is one of the two
  select m.org_id
    from public.memberships m
   where m.role_key = 'owner' and m.status = 'active'
   group by m.org_id
  having bool_and(m.user_id in (select id from eval))
),
retire as (
  select e.id from eval e
   where not exists (
     select 1 from public.memberships m
      where m.user_id = e.id and m.org_id in (select org_id from stranded)
   )
),
off as (
  update public.memberships set status = 'disabled'
   where user_id in (select id from retire) and status = 'active'
  returning 1
)
update public.users set status = 'disabled'
 where id in (select id from retire) and status = 'active';
