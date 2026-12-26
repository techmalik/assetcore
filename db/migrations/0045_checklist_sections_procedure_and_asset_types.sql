-- ============================================================================
-- 0045_checklist_sections_procedure_and_asset_types
-- NGML review, note 5: "Upload template and procedures".
--
-- NGML sent five field-inspection documents. Each is a procedure (PPE, tools,
-- hazards, responsibilities) followed by a checklist answered Yes / No / N/A
-- with remarks. A checklist here was a name and a flat list of sentences, so
-- four things had nowhere to go:
--
--   1. Sections. The earthing checklist is four groups of checks, and the
--      water bath heater has a step made of five sub-steps. An item may now
--      carry the section it sits under.
--   2. Readings. "Check earth electrode resistance is less than 5 ohms" has a
--      number behind it. An item may name a value the inspector records.
--   3. The procedure. The document the checklist was taken from is attached
--      to the checklist, and opened from any inspection raised with it.
--   4. Which assets it is for. A checklist names the asset types it applies
--      to, so a UPS is offered the UPS checklist and not the other forty.
--
-- And the wording: NGML's forms say Yes / No, the app said Pass / Fail. The
-- stored results stay pass / fail / na; answer_style only chooses the words.
--
-- items stays one jsonb array. An element is either a plain sentence, as
-- before, or {"item": "...", "section": "...", "value_label": "..."} when it
-- has a section or a reading. No existing checklist needs rewriting.
--
-- Idempotent.
-- ============================================================================

alter table public.inspection_templates
  add column if not exists answer_style       text   not null default 'pass_fail',
  add column if not exists asset_category_ids uuid[] not null default '{}',
  add column if not exists procedure_url      text,
  add column if not exists procedure_name     text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inspection_templates_answer_style_check') then
    alter table public.inspection_templates add constraint inspection_templates_answer_style_check
      check (answer_style in ('pass_fail', 'yes_no'));
  end if;
end $$;

comment on column public.inspection_templates.items is
  'The checks, in order. Each is a sentence, or {item, section, value_label} when it sits under a section or records a reading.';
comment on column public.inspection_templates.asset_category_ids is
  'Asset types (asset_categories) this checklist is for. Empty: offered for any asset.';
comment on column public.inspection_templates.procedure_url is
  'The procedure document, relative to the files API (inspection-procedures/...).';
comment on column public.inspections.checklist_results is
  '[{item, result, notes, section, value_label, value}], expanded from the '
  'inspection_templates row named by template_id when the inspection is raised.';
