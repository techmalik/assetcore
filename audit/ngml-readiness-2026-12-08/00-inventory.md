# 00 - Inventory (NGML readiness, 2026-12-08)

```
Question:    NGML staff are about to test AssetCore. Is it ready for what they will do: upload their
             Excel asset sheet, create locations and sites, have maintenance and inspections schedule
             themselves, and receive in-app and email notifications?
Decision:    Whether to put this build in front of NGML, and what must be done first.
Judged against: the five flows the owner named, run with NGML's own spreadsheet; no external spec.
Deliverable: readiness report with a go / go with conditions / no-go verdict, fixes on a branch,
             and a plan for what stays open.
Scope:       in: tenant app (apps/app), API (apps/api), database migrations, accounts and roles,
             notifications. out: platform console (apps/admin) beyond its sign-in exposure, the
             production host itself (not reachable from here).
Constraints: fixes on branch uat/ngml-readiness; nothing pushed, merged or deployed without the
             owner's go-ahead (pushing main deploys to production); deploy/docker-compose.dev.yml
             holds an unrelated local change and is left alone.
Done when:   each of the five flows has been driven end to end on a local copy with NGML's file,
             and every finding a tester would meet is fixed or listed as a condition.
```

## Baseline

- Audited: `main` at `3a5838b`, 2026-12-08. Fixes: branch `uat/ngml-readiness`, `3a5838b..4f8a19f` (5 commits).
- Stack: PostgreSQL 16 with row-level security, `apps/api` (Node 20, Express 5, TypeScript, zod, node-cron, nodemailer, exceljs), `apps/app` and `apps/admin` (React, Vite), shared `packages/domain`, `packages/rbac`, `packages/ui`.
- Deploy: push to `main` runs the `check` workflow, then `deploy.yml` runs `/opt/assetcore/deploy/deploy.sh` on the VPS. That script is not in the repository and was not audited.
- Document the app must match: none.
- Readers of this report: the owner.

## The attached spreadsheet

`asset_tag, category_code, plant_code.xlsx`: one sheet, 110 data rows, 84 distinct asset tags (26 rows reuse a tag already used higher up, for example `NGML-RGDD-CF-PRMS-BV-001` to `-008` and `PSV-001`). Headers are NGML's own (`asset_tag`, `category_code`, `plant_code`, `Value (NGN)`), dates are Excel date cells, status is "Operational" / "Not Operational", lifecycle is "In-services", one location (RGDD), one site (Crown Flour), six categories, none of which existed in the register. 83 rows carry no maintenance dates.

## Roles and seed accounts (for UAT)

Roles: owner (System Admin), admin, managing_director, executive_director, manager, supervisor, officer, hse_officer, plus read-only roles (viewer, auditor). Capability map: `packages/rbac/index.js`, section C of `03-security.md` has the expanded matrix.

Local test rig used: database `assetcore_ngml_uat`, `node scripts/migrate.mjs` then `node scripts/seed-dev.mjs` (one account per role, `<role>@ngml.example`, owner `a.okeke@ngml.example`; password in the script header). API on 8787, app on 5174, a local SMTP catcher on 2525.

## Workflows in scope and how each was checked

| Workflow | Evidence |
|---|---|
| Excel import of NGML's file | exercised in the browser and by API |
| Create location, create site | exercised in the browser |
| Maintenance schedule produces tasks and notices | exercised by API, screen checked |
| Inspection scheduling, repeat, reminders | exercised by API, form checked in the browser |
| In-app notifications | exercised |
| Email notifications | exercised against a local mail catcher (6 emails, links opened) |
| Sign-in, password change, session | exercised by API |
| Role gating of buttons (officer vs owner) | exercised in the browser for Maintenance and Inspections; other screens traced (see `06-frontend-ui.md`) |
| Security: route gates, role matrix, accounts, tenant scope | traced (see `03-security.md`) |

## Surfaces

Email: applies. Scheduled jobs: applies (`apps/api/src/jobs.ts`). Generated documents and exports: applies, traced only. Payments, AI features, CMS, native apps, public marketing pages: N/A, the app has none.

## Not reached

The production host (SMTP settings, which accounts exist there, `deploy.sh`), `apps/admin` screens, viewports below desktop in this round (a full phone and tablet pass is recorded in CHANGELOG as done in the previous round and was not repeated), dark and light contrast.
