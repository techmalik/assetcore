-- Permissions taken away from one person, on top of what their role gives.
-- A System Admin can make someone an Admin but take away, say, the audit log
-- and usage. Checked before the role and before any extra grant, so a removal
-- always wins. Kept to capabilities the API knows (validated there), and never
-- set on a System Admin.
alter table public.memberships
  add column if not exists removed_caps text[] not null default '{}';
