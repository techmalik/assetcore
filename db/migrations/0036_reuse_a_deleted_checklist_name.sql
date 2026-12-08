-- ============================================================================
-- 0036: a deleted inspection checklist no longer holds on to its name
-- ============================================================================
-- Deleting a checklist only hides it (deleted_at), but the name was unique
-- across hidden rows too. Delete "Valve walkdown", create it again, and the
-- app answered "That name is already in use" about a checklist nobody could
-- see. Uniqueness now applies to live checklists only.
--
-- The index keeps the constraint's name because the API recognises a
-- duplicate by that name.
-- ============================================================================

alter table public.inspection_templates drop constraint if exists inspection_templates_org_id_name_key;
drop index if exists public.inspection_templates_org_id_name_key;
create unique index inspection_templates_org_id_name_key
  on public.inspection_templates (org_id, name) where deleted_at is null;
