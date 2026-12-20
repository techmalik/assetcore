-- 0043: one work order for several assets (NGML review, note 2).
--
-- A job raised against several assets is kept as one work order per asset,
-- so each asset still has its own history, status, parts and completion
-- report, and one asset's job can close while another waits. batch_id ties
-- the set together: the jobs raised in one go share it, the detail panel
-- lists them, and a status move can be applied to all of them at once.
--
-- No table of its own: a set has nothing to say beyond which jobs are in it.
--
-- Idempotent: safe to run twice.

alter table public.work_orders
  add column if not exists batch_id uuid;

create index if not exists work_orders_batch_idx
  on public.work_orders (batch_id) where batch_id is not null;
