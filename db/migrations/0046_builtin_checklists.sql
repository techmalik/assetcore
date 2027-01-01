-- ============================================================================
-- 0046_builtin_checklists
-- NGML review, note 5.
--
-- NGML's five field-inspection checklists now ship with the app, with the
-- procedure document each was taken from (db/builtin/). The API installs
-- them for every organisation when it starts.
--
-- builtin_key says which built-in a checklist came from, so it is installed
-- once and only once: the index below counts deleted checklists too, which
-- is what stops a built-in an organisation deleted from coming back at the
-- next restart. A checklist made in the app has no key.
--
-- Idempotent.
-- ============================================================================

alter table public.inspection_templates add column if not exists builtin_key text;

create unique index if not exists inspection_templates_builtin_key_uidx
  on public.inspection_templates (org_id, builtin_key) where builtin_key is not null;

comment on column public.inspection_templates.builtin_key is
  'The built-in checklist (db/builtin/checklists.json) this one was installed from. Null for one made in the app.';
