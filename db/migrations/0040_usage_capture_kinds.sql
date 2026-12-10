-- ============================================================================
-- 0040_usage_capture_kinds
-- Usage also notes signs that a page was captured: the Print Screen key
-- (seen by the browser on Windows only, and not always), printing or saving
-- as PDF, and copying text (the number of characters, never the text). A
-- browser cannot see a screenshot taken with the system's own tools, so
-- these are signs, not a complete record.
-- Idempotent.
-- ============================================================================

alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events add constraint usage_events_kind_check
  check (kind in ('page_view', 'click', 'search', 'error', 'print_screen', 'print', 'copy'));
