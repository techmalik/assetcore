-- ============================================================================
-- 0047_report_logo
--
-- Every inspection, work order, maintenance task and defect can now be
-- downloaded as a PDF report. The report is headed by the organisation's
-- logo. report_logo_url is the one an administrator uploaded under Settings;
-- while it is null the report carries the logo that ships with the app
-- (db/builtin/report-logo.png, taken from NGML's own documents).
--
-- Idempotent.
-- ============================================================================

alter table public.organizations add column if not exists report_logo_url text;

comment on column public.organizations.report_logo_url is
  'The logo at the top of PDF reports, as a path under the organisation''s files. Null: the built-in logo.';
