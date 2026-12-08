# Implementation Plan: AssetCore (NGML user-testing readiness)

Generated: 2026-12-08 · From audit: `audit/ngml-readiness-2026-12-08/03-security.md` and `06-frontend-ui.md` · Audit baseline: `main @ 3a5838b` · Plan baseline (all file:line evidence below): `uat/ngml-readiness @ 4f8a19f`

This is a focused plan, not a full seven-wave audit plan. Its wave order is by what an NGML tester meets first:

- Wave 1: the five flows NGML named (Excel import, locations and sites, maintenance scheduling, inspection scheduling, in-app and email notifications) and account sign-in.
- Wave 2: remaining security.
- Wave 3: remaining MEDIUM UI findings.
- Wave 4: honesty items (pages that promise what does not exist) and the LOW copy batch.


> Status at 2026-12-08, end of round 2: TASK-1.2 to TASK-1.11 are done on `uat/ngml-readiness` (decision Q1 answered yes by the owner). TASK-1.1 and waves 2 to 4 are open. The status table below predates this note.

## How to execute this plan

1. Work wave by wave, in order, one session at a time. Never run two sessions on this plan at once.
2. Inside a wave, do the tasks in the order listed. Each task is one commit.
3. Before starting a task, open the files it names and find the symbol it cites. Line numbers are as at `4f8a19f` and drift as tasks land; the symbol or grep pattern is the anchor.
4. Run the task's Verify step and read the result before committing. Then run the checks in section 0 rule 9.
5. Update the Status table in the same commit as the task.
6. A task whose premise does not match the code: stop and ask. Do not improvise.
7. Never run a task marked BLOCKED until the decision or owner action it names is recorded in this file.
8. At the end of a wave: show the evidence, list deviations, stop and wait for the owner. Do not push `main`.

## 0. Rules for every task (binding)

Owner rules (all given 2026-12-08 unless dated otherwise):

1. Pushing `main` deploys to production. UAT fix rounds are committed on a topic branch (`uat/ngml-readiness`) and fast-forwarded to `main` only with the owner's go-ahead. No task pushes or merges to `main`.
2. Leave `deploy/docker-compose.dev.yml` alone. It carries an unrelated local change. Never stage it. Prove it after every commit: `git show --stat HEAD` must not list it.
3. Migrations are numbered files in `db/migrations`. Take the next free number at execution time (written `<NEXT>` in this plan). Never edit an applied migration (0001 to 0033 are applied). `scripts/migrate.mjs` tracks by file name, so a new file is the only way a change reaches a host.
4. No em dashes anywhere: not in code comments you write, UI copy, commit messages, tests or docs. Use commas, colons or hyphens. Existing files contain some; do not add more, and do not mass-rewrite old ones.
5. Commit titles describe the effect for a user or operator in a plain sentence ("Let the person a maintenance task is assigned to mark it done"), not the mechanism. Put the task ID on the last line of the commit body: `TASK-1.2`.
6. Code comments explain why, in plain words, in the style already in the repo (see the comment above `loginLimiter` in `apps/api/src/auth/routes.ts`). No comment that only restates the code.
7. UI copy is sentence case, plain words, and uses "System Admin" for the owner role.
8. Do not repeat any password in this plan, in commits, in tests' output or in chat. Test accounts and their password live in `apps/api/test/fixtures.ts` and `scripts/seed-dev.mjs`.

Conventions:

9. After every task, from the repo root: `npm run check` must pass (lint, typecheck, deadcode, both builds, app tests, API tests). It needs `TEST_DATABASE_URL=postgres://assetcore_app:assetcore_app@localhost:5432/assetcore_test` and `TEST_DATABASE_URL_OWNER` pointing at a local superuser on `assetcore_test`. Lint runs inside `apps/app` (`cd apps/app && npm run lint`, limit 2 warnings); the root `npm run lint` delegates to it.
10. Every security or permission fix is pinned by an automated negative test in `apps/api/test`, and its Verify includes a mutation check: remove the new guard, see the new test fail, restore the guard.
11. Every new tenant route carries `requireCap(...)` or is added to `OPEN_TO_ANY_MEMBER` in `apps/api/test/routeGates.test.ts` with a reason. That test fails CI otherwise.
12. New tables under row-level security state policies and grants for every verb, and their writes are verified as the runtime role `assetcore_app`, not the owner role.
13. Add an entry under "Unreleased" in `CHANGELOG.md` for anything a user or operator would notice, in the plain style already there. One entry per wave is enough; extend it per task.

Scope fence:

14. This plan changes only what its tasks name. No redesign, no new modules, no dependency upgrades other than TASK-2.10. A defect found outside a task goes into `audit/ngml-readiness-2026-12-08/OUT-OF-SCOPE.md` (create it on first use) and is not fixed.
15. MFA and SSO are parked by the owner and are not raised here.

Evidence and stop point:

16. UI tasks: a before and an after screenshot at 1280px and 390px wide, saved under `audit/ngml-readiness-2026-12-08/evidence/wave-<n>/TASK-<id>-<before|after>-<width>.png`. API tasks: the test name and its pass output in the wave report.
17. At the end of each wave: stop and wait for the owner's reply. Deploying needs the owner's go-ahead.

Conflict rule: when a task disagrees with the code or with these rules, stop and ask. When a task would need a behaviour change outside the fence, log it in `OUT-OF-SCOPE.md` and skip that part.

## Repo orientation

Monorepo with npm workspaces. `apps/api` is Express 5 + TypeScript + Postgres (`pg`), run as the non-owner DB role `assetcore_app` under row-level security; `apps/app` is the tenant SPA (React + Vite, plain JSX); `apps/admin` is the platform console SPA; `packages/rbac` holds the one role to capability map used by both API and UI (`ROLE_CAPABILITIES`, `can`); `packages/domain` holds shared enums. Auth: `apps/api/src/auth/routes.ts` (login, refresh, logout, forgot, reset, change password), access token is a 60 minute JWT (`JWT_ACCESS_TTL`, `apps/api/src/config.ts:10`), refresh token is an httpOnly cookie. Gates: `apps/api/src/routes/index.ts:53` applies `requireAuth, requireOrg, requireActiveMembership` to every tenant route; each route adds `requireCap('<capability>')` from `apps/api/src/middleware/rbac.ts`; `hasCap(req, cap)` is the in-handler form. Tenancy and site scope: every tenant query runs through `withOrgContext(claimsFromReq(req), ...)` (`apps/api/src/db.ts`), which sets `app.org_id`, `app.user_id`, `app.role_key`, `app.site_ids`; policies read them through `current_org_id()`, `current_user_id()`, `current_site_ids()`. The owner pool (`ownerPool`, `withOwnerTx`) bypasses RLS and is confined to auth, member management and jobs. Migrations: `db/migrations/NNNN_name.sql`, applied in name order by `scripts/migrate.mjs`, hand-written SQL, latest is `0033`. UI routing and sidebar share `apps/app/src/routes.js`; API calls go through `apps/app/src/lib/apiClient.js` and the per-entity modules in `apps/app/src/lib/db/`; error codes map to sentences in `apps/app/src/lib/errors.js`. Rule files: `CHANGELOG.md` (style of record), `docs/SECURITY.md`, `docs/DEPLOYMENT.md`, `apps/api/test/README.md`.

## Verification setup

- Database: a local Postgres with a database `assetcore_test`. Export `TEST_DATABASE_URL` and `TEST_DATABASE_URL_OWNER` as in rule 9. The API tests migrate that database themselves (`apps/api/test/globalSetup.ts`), so policies, triggers and grants are installed the way production installs them, and requests run as `assetcore_app`.
- API tests: `npm run test:api` (vitest + supertest). Sign in as a fixture user with `apiAs(USERS.<name>.email)` from `apps/api/test/helpers.ts`. Fixture users (`apps/api/test/fixtures.ts`): `ownerA` (owner), `opsManagerA` (manager), `viewerA` (viewer), `fieldTechA1` (officer, scoped to `SITE_A1`), `hseOfficerA1` (hse_officer, scoped to `SITE_A1`), `ownerB` (owner of a second org). `ASSET_A1` is in `SITE_A1`, `ASSET_A2` in `SITE_A2`.
- App tests: `npm run test:app` (vitest, `apps/app/src/lib/__tests__`).
- Browser: `npm run e2e` builds `assetcore_e2e`, runs the dev seed (one account per role, `<role>@ngml.example`, owner `a.okeke@ngml.example`; password in the header of `scripts/seed-dev.mjs`) and runs Playwright (`e2e/smoke.spec.js`). For manual checks run `npm run dev:api` and `npm run dev:app` against a dev database seeded with `npm run seed:dev`.
- Fallback with no database: run `cd apps/app && npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:app`, state in the wave report that API tests were not run, and do not mark any API task done.

## Owner actions

1. On the production host set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (a real sender address; the default `no-reply@assetcore.local` is rejected by real relays) and `APP_ORIGIN` (the public https address, used in every emailed link), restart the API, then sign in and press "Send me a test email" under Notifications, Preferences. Without this, no invite, reset or alert email is sent.
2. S-02: on the host run `select email from users where email like '%@ngml.example' or email = 'admin@assetcore.io';` and disable every account it returns. Those are dev-seed accounts with a password printed in the repo.
3. S-10: rotate the `assetcore_app` database password on the host if it is still the default from `db/migrations/0001_baseline.sql:1025` (steps in `docs/DEPLOYMENT.md`, "Rotate the app role password"), and update `DATABASE_URL` to match.
4. S-01: on the host run `select email, must_change_password from users where email in ('paul.o@ngml.com','hayatu.s@ngml.com');` after the next deploy. `true` means that person has not yet chosen a private password; ask them to sign in and do it, or disable the account.
5. NGML to supply unique asset tags for the 26 rows in their spreadsheet that reuse a tag. The import reports each against the row that used the tag first and skips it.
6. Deploy: fast-forwarding `main` deploys to production. Give the go-ahead per wave.
7. S-11 (only when Q7 is answered "restrict"): supply the IP addresses allowed to open the platform console.

## Decisions needed before execution

Each has a recommendation. If the owner says "go with your recommendations", the plan proceeds exactly as the tasks are written (every task already encodes the recommended option). A different answer means the named task is rewritten before it runs. Record each answer and its date here, and copy any rule it creates into section 0.

- **Q1 (NEW-01). May a person complete work assigned to them without holding the wider update capability?** Today an Officer can be assigned a maintenance task or an inspection and is then refused when completing it. Options: (a) the assignee may complete their own task or inspection, enforced on the server by "assigned to the caller", limited to the completion fields; (b) give the Officer role `pm:update` and `inspection:update`, which also lets every Officer reassign and edit everybody's tasks; (c) leave as is and tell NGML to assign only to Supervisors. Recommendation: (a), because it matches how the role is described ("works assigned jobs on site") and grants nothing beyond the person's own work. Tasks: TASK-1.2, 1.3, 1.4. Answer: pending.
- **Q2 (S-04). Account lockout threshold.** Options: (a) 10 wrong passwords in a row for one email address locks sign-in for that address for 15 minutes, cleared by a correct sign-in after the wait or by any password reset; (b) 5 wrong, 30 minutes; (c) no lockout. Recommendation: (a): strict enough to stop guessing, loose enough that a tester who mistypes is not stuck for long. Note the trade: anyone who knows a tester's email can lock that tester out for 15 minutes at a time. Task: TASK-2.3. Answer: pending.
- **Q3 (S-07). Who gets to see a password reset link on screen?** Options: (a) the link is shown only when the email could not be delivered, and then only to a System Admin; an Admin gets a message to ask a System Admin or to set up email; (b) the link is shown only when the email could not be delivered, to any Admin; (c) leave as is (link always shown). Recommendation: (a). It closes "an Admin resets a director's password and signs in as them". It costs nothing once owner action 1 is done. Task: TASK-2.4. Answer: pending.
- **Q4 (S-05). What may a member restricted to some sites see of other sites' records?** Recommendation: defects, risk assessments, audit findings, depreciation and asset transfers follow the site of the record or of its asset; a record with no site and no asset is organisation-wide and visible to all members (the rule `maintenance_events` already uses, `db/migrations/0008_maintenance_events.sql:44-51`); approvals stay person-routed and are not site-filtered; spare parts stay organisation-wide (the warehouse page is not open yet). Alternative: leave everything organisation-wide for UAT and tell NGML site restriction covers assets, work orders, maintenance, inspections and licences only. Tasks: TASK-2.5, 2.6. Answer: pending.
- **Q5 (S-16). May read-only roles comment on an asset's timeline?** Options: (a) commenting needs at least one capability that is not a read capability, so Auditor and Viewer cannot, everyone else can; (b) leave as is (any member). Recommendation: (a), because those two roles are sold as read-only. Task: TASK-2.11. Answer: pending.
- **Q6 (S-09). Enforce a Content-Security-Policy before UAT?** Options: (a) add the safe headers (frame, HSTS, nosniff, referrer) and an enforcing CSP, checked in a browser through the real nginx image before commit; (b) add the safe headers now and the CSP in report-only mode; (c) headers only. Recommendation: (a) when the session can run Docker, (b) when it cannot (the task states this as a fixed rule, not a choice for the executor). Task: TASK-2.7. Answer: pending.
- **Q7 (S-11). Should the platform console (`/admin/`) be reachable from the whole internet?** Options: (a) restrict by IP allow-list in nginx (needs owner action 7); (b) leave public, protected by platform-admin sign-in only. Recommendation: (a). TASK-2.8 ships the mechanism defaulting to "allow all", so nothing changes on the host until the owner lists addresses. Answer: pending.
- **Q8 (S-01 remainder). Remove the published evaluation password from the repo's working tree?** It is printed in a comment in `db/migrations/0019_ngml_evaluation_accounts.sql:17-18` and in `docs/uat/` and `uat/`. It stays in git history whatever is done. Options: (a) redact it in `docs/uat/` and `uat/` and leave migration 0019 untouched (rule 3); (b) also edit the comment in 0019 (a comment-only exception to rule 3; safe for the runner, which tracks file names); (c) do nothing. Recommendation: (a). The real protection is migration 0033 plus TASK-1.11, and owner action 4. Task: TASK-2.2. Answer: pending.
- **Q9 (UI-08). Warehouse Inventory for UAT.** Options: (a) keep it "Coming soon", and make the screens that lean on it honest (hide the empty parts picker, give the collapsed sidebar icon a label); (b) open the existing `pages/SpareParts.jsx` to testers. Recommendation: (a): that page has not been through this audit. Task: TASK-4.1. Answer: pending.
- **Q10 (UI-13). Integrations page for UAT.** Options: (a) keep the page, reword it as configuration that is saved but not yet active, drop the claims; (b) hide the page. Recommendation: (a). Task: TASK-4.2. Answer: pending.
- **Q11 (UI-23). Work order completion report.** Options: (a) add a close dialog (hours, completion notes, root cause, failure mode, downtime), every field optional; (b) declare it out of UAT scope and tell NGML. Recommendation: (a): Analytics MTTR and downtime read these fields and are empty without it. Task: TASK-3.11. Answer: pending.
- **Q12 (UI-18). Archiving a location that still has sites.** Options: (a) refuse while it has sites, and say how many; (b) archive and clear the sites' location link. Recommendation: (a): (b) leaves sites that cannot be picked on the asset form. Tasks: TASK-3.5, 3.6. Answer: pending.
- **Q13 (UI-12). Export for roles without `report:read`.** Options: (a) only hide the buttons that bounce; (b) also open the Export page to any role with at least one exportable dataset. Recommendation: (a): (b) is a permission change during UAT. Task: TASK-3.1. Answer: pending.

## Status

Findings already fixed on this branch (no task):

| Finding | What | Status |
|---|---|---|
| UI-01 | Password change kept the session | Fixed 82ac380 |
| UI-02 | Organisation and currency editable by owner only in the UI | Fixed 82ac380 |
| UI-03 | Notification detail and bell count | Fixed 7f090fc |
| UI-04 | Email column in preferences now real | Fixed 7f090fc |
| UI-05 | "Complete" on inspections gated on `inspection:update` | Fixed 7f090fc (assignee gap continues as NEW-01) |
| UI-06 | "Mark done" gated on `pm:update` | Fixed 7f090fc (assignee gap continues as NEW-01) |
| UI-07 | Map, scanner and analytics links open the asset | Fixed 82ac380 |
| UI-09 | PM-task notification opens on its task | Fixed 7f090fc |
| UI-11 | Defects Resolved or Closed filter | Fixed 82ac380 |
| S-03 | Only failed sign-ins count toward the per-IP limit | Fixed 82ac380 |
| S-14 | Import body limit raised for `/api/assets/import` | Fixed 7561275 |
| S-15 | Tokens and cookies redacted from request logs | Fixed 82ac380 |
| S-01 | Evaluation accounts must change the published password | Mitigated 4f8a19f (migration 0033). Remainder: TASK-2.2, TASK-1.11, owner action 4 |
| S-10 | Default `assetcore_app` DB password | Owner action 3 (no code task) |
| U-01, U-02 | Same as UI-02 and UI-05 | Fixed 82ac380, 7f090fc |

Open findings checked against `4f8a19f`: every one listed below was re-read in the current code and is still present. None was found already fixed. NEW-02 was narrowed (see TASK-2.12 and Deferred).

| Task | Title | Status (todo / done <SHA> / skipped: reason) |
|---|---|---|
| TASK-1.1 | Add a rerunnable browser check of the five NGML flows | todo |
| TASK-1.2 | Let the person a maintenance task is assigned to mark it done | todo (Q1) |
| TASK-1.3 | Let the inspector an inspection is assigned to complete it | todo (Q1) |
| TASK-1.4 | Show Mark done and Complete to the assignee | todo (Q1) |
| TASK-1.5 | Keep maintenance schedules reachable once tasks exist | todo |
| TASK-1.6 | Keep a schedule's site in step when its asset is changed | todo |
| TASK-1.7 | Let maintenance schedules be edited and paused | todo |
| TASK-1.8 | Let inspection checklists be created and edited in the app | todo |
| TASK-1.9 | Give every notification kind a label, a switch and somewhere to go | todo |
| TASK-1.10 | Say so when a forgotten-password email cannot be sent | todo |
| TASK-1.11 | Enforce the forced password change on the server | todo |
| TASK-2.1 | Refuse to run the dev seed against a production database | todo |
| TASK-2.2 | Take the published evaluation password out of the UAT notes | todo (Q8) |
| TASK-2.3 | Lock sign-in for an address after repeated wrong passwords | todo (Q2) |
| TASK-2.4 | Stop showing a reset link the email already delivered | todo (Q3) |
| TASK-2.5 | Keep defects and risks inside a member's sites | todo (Q4) |
| TASK-2.6 | Keep audit findings, depreciation and transfers inside a member's sites | todo (Q4) |
| TASK-2.7 | Send security headers with both web apps | todo (Q6) |
| TASK-2.8 | Send platform-console resets to the account's own address, and allow an IP allow-list | todo (Q7) |
| TASK-2.9 | Show licence fee, contract and notes to the System Admin only | todo |
| TASK-2.10 | Move file uploads to multer 2 | todo |
| TASK-2.11 | Keep read-only roles from writing to an asset's timeline | todo (Q5) |
| TASK-2.12 | Sign out every open tab when one signs out | todo |
| TASK-3.1 | Hide dashboard buttons that bounce the role straight back | todo (Q13) |
| TASK-3.2 | Save a work order's estimated cost as an estimate | todo |
| TASK-3.3 | Refuse moving a draft that is waiting on a named approver | todo |
| TASK-3.4 | Hide Approve and Dismiss on a draft waiting for approval | todo |
| TASK-3.5 | Require a location on every site | todo (Q12) |
| TASK-3.6 | Refuse archiving a location that still has sites | todo (Q12) |
| TASK-3.7 | Export manufacturer, model, serial number and tags typed on the asset form | todo |
| TASK-3.8 | Confirm destructive actions and report failures on defects, risks and approvals | todo |
| TASK-3.9 | Allow Deferred on a defect only after an approved deferral | todo |
| TASK-3.10 | Open the record from the calendar and from a defect's work order | todo |
| TASK-3.11 | Ask for a completion report when a work order is closed | todo (Q11) |
| TASK-4.1 | Make the screens that lean on Warehouse Inventory honest | todo (Q9) |
| TASK-4.2 | Reword Integrations as saved configuration, not live connections | todo (Q10) |
| TASK-4.3 | Fix the low-severity copy and feedback items in one pass | todo |

## Wave 1: What NGML testers meet first

### TASK-1.1: Add a rerunnable browser check of the five NGML flows
- **Severity**: HIGH
- **Category**: workflow
- **Effort**: L (needs its own session)
- **Depends on**: none
- **Finding**: core-journey check required by the plan format; exercises NEW-01, UI-16, UI-17
- **Files**: `e2e/ngml-journey.spec.js` (new)

**Problem**: The only browser test is `e2e/smoke.spec.js`, which signs in as each role and opens each page. Nothing drives the flows NGML will test, so NEW-01 (an Officer cannot complete a task assigned to them) reached this audit only through a manual runtime check. Every later wave needs one command that proves the main path still works.

**Fix**:
1. Read `e2e/smoke.spec.js:1-60` and `e2e/env.mjs` for how the suite signs in (seed accounts `<role>@ngml.example`, owner `a.okeke@ngml.example`, password constant at `e2e/smoke.spec.js:13`) and reuse the same sign-in steps and the same `watch(page)` failure collector by copying the helper into the new file.
2. Write `e2e/ngml-journey.spec.js` with one `test.describe.serial` block and these tests, each using unique names with a timestamp suffix:
   - J1 "manager adds a location and a site": as `manager@ngml.example`, Admin, Locations: add a location; Sites: add a site under it; expect both in their lists.
   - J2 "manager imports a register": on Assets, open Import, upload a 3-row CSV built in the test (columns `asset_tag,name,category_code,plant_code` using the category and site from the seed), expect the preview to say 3 will be created, confirm, expect the 3 rows in the list.
   - J3 "manager schedules maintenance for an officer": on Maintenance, Schedule PM, title unique, frequency monthly, next due today, assignee the seeded officer, an asset from J2; expect the toast that the first task is on the list and the task row visible.
   - J4 "officer marks the assigned task done": as `officer@ngml.example`, Maintenance, "Assigned to me", expect a "Mark done" button on that row, press it, save, expect the row to leave the active list. Mark this test `test.fixme` with the reason string `NEW-01, enabled by TASK-1.4`.
   - J5 "supervisor schedules an inspection for an officer and the officer completes it": as `supervisor@ngml.example` create an inspection assigned to the officer, due today; as the officer open Inspections, expect "Complete", fill findings and a rating, save, expect it under Completed. Mark `test.fixme` with reason `NEW-01, enabled by TASK-1.4`.
   - J6 "the officer was told in the app": as the officer open Notifications and expect a row titled "PM task assigned to you: <title>" with an "Open maintenance task" button that lands on `/maintenance?tab=pm&id=`.
3. Do not test email delivery here: the e2e environment has no SMTP relay. Email is covered by `apps/api/test/inspectionRepeatAndEmail.test.ts` and owner action 1.

**Siblings**: none found: `ls e2e` shows only `smoke.spec.js` and `env.mjs`.

**Must not break**: `e2e/smoke.spec.js` keeps passing; the CI `e2e` job (`.github/workflows/check.yml:42-73`) runs every spec, so the two tests that fail at baseline must be `fixme`, not failing.

**Verify**: `npm run e2e` passes with J1, J2, J3, J6 green and J4, J5 reported as fixme. Temporarily remove the `fixme` from J4 and confirm it fails at "Mark done" (this proves the test detects NEW-01), then restore it.

### TASK-1.2: Let the person a maintenance task is assigned to mark it done
- **Severity**: HIGH
- **Category**: workflow
- **Effort**: M (1-3h)
- **Depends on**: none (decision Q1, recommended option a)
- **Finding**: NEW-01
- **Files**: `apps/api/src/routes/pmTasks.ts`, `apps/api/src/assignee.ts` (new), `apps/api/test/assigneeCompletion.test.ts` (new)

**Problem**: `PATCH /pm-tasks/:id` is gated `requireCap('pm:update')` (`apps/api/src/routes/pmTasks.ts:75`) and so is `POST /pm-tasks/:id/report` (`:181`). The `officer` role holds `pm:read` only (`packages/rbac/index.js:109-118`, `ROLE_CAPABILITIES.officer`). The assign modal lists every member, so a manager can assign a task to an Officer (`saveAssignment` in `apps/app/src/pages/Maintenance.jsx:101-106`), the Officer is notified (`pm_assigned`, `pmTasks.ts:115-123`), and is then refused 403 when completing it. The database does not object: `pm_tasks_upd` checks organisation and site only (`db/migrations/0004_locations_rbac.sql`, `alter policy pm_tasks_upd`).

**Fix**:
1. Create `apps/api/src/assignee.ts` exporting `async function isAssignedTo(req, table, column)` where `table` is the literal `'pm_tasks'` or `'inspections'` and `column` the literal `'assignee_id'` or `'inspector_id'` (a closed union, never request input). It runs, through `withOrgContext(claimsFromReq(req), ...)`, `select <column> as who from public.<table> where id = $1` with `req.params.id` and returns `rows[0]?.who === req.claims!.sub`. A row the caller cannot see returns false.
2. In `pmTasks.ts`, change the gate on `PATCH /pm-tasks/:id` from `requireCap('pm:update')` to `requireCap('pm:read')` and, as the first lines of the handler after the zod parse: `const full = hasCap(req, 'pm:update')`. When `!full`:
   - if `!(await isAssignedTo(req, 'pm_tasks', 'assignee_id'))` answer `403 { error: 'forbidden', capability: 'pm:update' }`;
   - if the parsed patch has any key other than `status`, `notes`, `checklist_results`, `completed_at`, answer the same 403;
   - if `status` is present and is not `'in_progress'` or `'completed'`, answer the same 403.
3. On `POST /pm-tasks/:id/report`, change `requireCap('pm:update')` to `requireCap('pm:read')` followed by a middleware (before `...uploadRoute(...)`, so nothing is written to disk for a refused caller) that calls `next()` when `hasCap(req, 'pm:update')` or `await isAssignedTo(req, 'pm_tasks', 'assignee_id')`, and otherwise answers the same 403.
4. Leave everything after the check unchanged (the completion path writes `maintenance_events`, the asset dates, health and the audit row).
5. Comment above the check, in plain words: the person a task is assigned to may finish it and nothing else; assigning, rescheduling and other people's tasks still need `pm:update`.

**Siblings**: inspections have the same gap: TASK-1.3. Work orders do not: `officer` holds `wo:update` and `wo:transition`. `POST /pm/generate` (`pmTasks.ts:209`) stays `pm:create`. Grep to finish: `grep -n "requireCap('pm:update')" apps/api/src/routes` and list what remains (expected: `pmSchedules.ts` PATCH and DELETE only).

**Must not break**: holders of `pm:update` behave exactly as before; `apps/api/test/routeGates.test.ts` still finds a `requireCapMiddleware` on both routes; `apps/api/test/assignmentNotifications.test.ts` stays green.

**Verify**: add `apps/api/test/assigneeCompletion.test.ts`. As `opsManagerA` create a PM schedule on `ASSET_A1` due today (the POST generates the task) and read the task id from `first_task.id`. Then: (1) `fieldTechA1` PATCH `{status:'completed'}` while unassigned: 403; (2) `opsManagerA` assigns it to `fieldTechA1`; `viewerA` PATCH `{status:'completed'}`: 403; (3) `fieldTechA1` PATCH `{due_date:'2030-01-01'}`: 403; (4) `fieldTechA1` PATCH `{assignee_id: <viewerA id>}`: 403; (5) `fieldTechA1` PATCH `{status:'completed', notes:'done'}`: 200 and a `maintenance_events` row exists with `pm_task_id` = the task (check with `withClient`). Run `npm run test:api`. Mutation check: make `isAssignedTo` return `true` unconditionally, confirm case 2 goes red, restore.

### TASK-1.3: Let the inspector an inspection is assigned to complete it
- **Severity**: HIGH
- **Category**: workflow
- **Effort**: M (1-3h)
- **Depends on**: TASK-1.2 (uses `apps/api/src/assignee.ts`)
- **Finding**: NEW-01
- **Files**: `apps/api/src/routes/inspections.ts`, `apps/api/test/assigneeCompletion.test.ts`

**Problem**: `PATCH /inspections/:id` is gated `requireCap('inspection:update')` (`apps/api/src/routes/inspections.ts:153`) and so is `POST /inspections/:id/report` (`:295`). `officer` holds `inspection:create` and `inspection:read` but not `inspection:update` (`packages/rbac/index.js:112`), and `manager` holds `inspection:read` only (`:65`). An Officer can raise an inspection, be named its inspector (`inspection_assigned` notification, `inspections.ts:138-146` and `:206-214`), and is refused when completing it. The role card says the Officer "logs inspections" (`packages/rbac/index.js:236`).

**Fix**:
1. On `PATCH /inspections/:id` change the gate to `requireCap('inspection:read')` and, after the zod parse, `const full = hasCap(req, 'inspection:update')`. When `!full`:
   - if `!(await isAssignedTo(req, 'inspections', 'inspector_id'))` answer `403 { error: 'forbidden', capability: 'inspection:update' }`;
   - if the parsed patch has any key other than `status`, `findings`, `notes`, `checklist_results`, `condition_rating`, `completed_date`, answer the same 403;
   - if `status` is present and is not `'completed'`, answer the same 403.
2. On `POST /inspections/:id/report` change the gate to `requireCap('inspection:read')` plus the same pre-upload middleware as TASK-1.2 step 3, with `'inspections'`, `'inspector_id'` and capability `inspection:update`.
3. Leave the completion path (rating required, repeat scheduling, notifications) unchanged.

**Siblings**: inspection template routes (`inspections.ts:348,373,391`) stay `inspection:update`. Completing an inspection can raise defects through `POST /defects` (`defect:create`, which `officer` holds). Grep to finish: `grep -n "requireCap('inspection:update')" apps/api/src/routes/inspections.ts` and list what remains (expected: the three template routes).

**Must not break**: `apps/api/test/inspectionRepeatAndEmail.test.ts` stays green; a repeating inspection completed by its inspector still schedules its successor.

**Verify**: extend `assigneeCompletion.test.ts`. As `hseOfficerA1` create an inspection on `ASSET_A1` (site `SITE_A1`) with `inspector_id` = `fieldTechA1`. Then: (1) `viewerA` PATCH `{status:'completed', condition_rating:4, findings:'ok'}`: 403; (2) `fieldTechA1` PATCH `{inspector_id: <viewerA id>}`: 403; (3) `fieldTechA1` PATCH `{scheduled_date:'2030-01-01'}`: 403; (4) `fieldTechA1` PATCH `{status:'completed', condition_rating:4, findings:'ok'}`: 200 with `status` completed. Mutation check as in TASK-1.2 (case 1 goes red), restore.

### TASK-1.4: Show Mark done and Complete to the assignee
- **Severity**: HIGH
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: TASK-1.2, TASK-1.3, TASK-1.1
- **Finding**: NEW-01
- **Files**: `apps/app/src/pages/Maintenance.jsx`, `apps/app/src/pages/maintenance/TasksTable.jsx`, `apps/app/src/components/InspectionsPanel.jsx`, `packages/rbac/index.js`, `e2e/ngml-journey.spec.js`

**Problem**: The buttons follow the capability only. `Maintenance.jsx:226` passes `onComplete={canAssign ? setCompleting : null}` where `canAssign = can('pm:update')` (`:38`), and `TasksTable.jsx:53` and the mobile card list below it render "Mark done" only when `onComplete` is set. `InspectionsPanel.jsx:566` renders "Complete" only when `canReassign` (`can('inspection:update')`, `:382`). After TASK-1.2 and 1.3 the server accepts the assignee, but the assignee has no button.

**Fix**:
1. `Maintenance.jsx`: pass `onComplete={setCompleting}` always and a new prop `canComplete={(t) => canAssign || t.assignee_id === user?.id}` (`user` is already in scope, `:31`).
2. `TasksTable.jsx`: accept `canComplete` and render "Mark done" when `onComplete && canComplete(t) && t.status !== 'completed' && t.status !== 'skipped'`, in both the desktop table (`:53`) and the mobile card list (grep `Mark done` in the file; there are two).
3. `InspectionsPanel.jsx:566`: change the condition to `(ins.status === 'completed' || canReassign || ins.inspector_id === user?.id)` (`user` is in scope, `:376`). Leave "Reassign" on `canReassign`.
4. `packages/rbac/index.js`, `ROLE_DESCRIPTIONS.officer.covers` (`:237`): add `'Maintenance and inspections assigned to them (complete)'`. The file's own comment asks for `covers` to stay in step.
5. `e2e/ngml-journey.spec.js`: remove `test.fixme` from J4 and J5.

**Siblings**: the report-for-approval step after completion (`canSendReport`, `Maintenance.jsx:138`) already follows `approval:create`, which `officer` holds. No other screen offers PM or inspection completion: `grep -rn "updatePMTask\|updateInspection" apps/app/src` finds only `taskModals.jsx`, `Maintenance.jsx` and `InspectionsPanel.jsx`.

**Must not break**: a Viewer or Auditor (not the assignee) still sees no "Mark done" and no "Complete"; "Assign" and "Reassign" stay behind the update capability.

**Verify**: `npm run e2e` with J4 and J5 now green. Manual: sign in as the seeded viewer, open Maintenance and Inspections, expect no completion button on any open row. Screenshots per rule 16 of the Officer's task row before and after.

### TASK-1.5: Keep maintenance schedules reachable once tasks exist
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: UI-16
- **Files**: `apps/app/src/pages/Maintenance.jsx`, `apps/app/src/pages/maintenance/schedules.jsx`

**Problem**: `SchedulesView` (the only list of schedules, with Archive) renders in exactly one branch: when no task is due in the next 30 days and the overdue filter is off (`apps/app/src/pages/Maintenance.jsx:217-228`, the `visibleTasks.length === 0` branch). Since 7f090fc a new schedule that is already due creates its first task at once (`apps/api/src/routes/pmSchedules.ts:77`), so the moment a tester creates a schedule the schedules list disappears and there is no way back to it. Its heading also hardcodes "No active tasks in the next 30 days" (`schedules.jsx:8`).

**Fix**:
1. In `Maintenance.jsx` add `const [view, setView] = useState('tasks')` and, inside the `tab === 'pm'` header controls (next to the "Assigned to me" pill, `:163`), a two-button segmented control "Tasks" and "Schedules" using the existing `filter-pill` class and the same selected styling as the "Completed" pill.
2. In the PM body, when `view === 'schedules'` render `<SchedulesView ... />` (after the loading and error branches, before every task branch). When `view === 'tasks'` keep the current branches, except the `visibleTasks.length === 0` branch that renders `SchedulesView`: replace it with an empty state reading "No tasks due in the next 30 days." and a button "View schedules" that calls `setView('schedules')`.
3. Hide "Assigned to me" and "Completed" while `view === 'schedules'` (they filter tasks).
4. `schedules.jsx`: replace the hardcoded sentence at `:8` with `{schedules.length} maintenance schedule{schedules.length !== 1 ? 's' : ''}.` and render an `EmptyState` "No schedules yet" when the list is empty.
5. Pass `canManage={canAssign}` instead of `canCreate` (`Maintenance.jsx:223`): Archive calls `DELETE /pm-schedules/:id`, which is gated `pm:update` (`pmSchedules.ts:109`), not `pm:create`. A Supervisor holds `pm:update` without `pm:create` and is wrongly denied the button today.

**Siblings**: the `EmptyPM` first-run state (`Maintenance.jsx:217-218`) stays. A deep link `?tab=pm&id=` must land on the task list: `view` always starts as `'tasks'` and is not saved anywhere (no localStorage, no URL parameter).

**Must not break**: the deep link from a notification still scrolls to its task (`Maintenance.jsx:51-60`); the tab badges; the week strip.

**Verify**: manual, as the seeded manager: create a schedule due today, see its task, press "Schedules", see the schedule with Archive; press "Tasks", see the task. As the seeded supervisor: "Schedules" shows Archive. As the seeded viewer: no Archive. Screenshots per rule 16. `npm run check`.

### TASK-1.6: Keep a schedule's site in step when its asset is changed
- **Severity**: MEDIUM
- **Category**: backend
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: UI-16 (server half; needed before the edit form in TASK-1.7)
- **Files**: `apps/api/src/routes/pmSchedules.ts`, `apps/api/test/pmScheduleEdit.test.ts` (new)

**Problem**: `POST /pm-schedules` derives `site_id` from the asset when the form sends only the asset (`apps/api/src/routes/pmSchedules.ts:62-66`) and refuses a shut-down site (`:55-57`). `PATCH /pm-schedules/:id` (`:91-107`) does neither: it writes whatever keys arrive. No UI calls PATCH today (`apps/app/src/lib/db/pmSchedules.js:1-13` has list, create, archive only), so this is latent; TASK-1.7 adds the caller, and an edit that changes the asset would leave the schedule and its future tasks on the old site, outside site-scoped views.

**Fix**:
1. In the PATCH handler, before `buildSet`: copy `parsed.data` into `data`. When `'asset_id' in data` and `!('site_id' in data)`: if `data.asset_id` is a string, read `select site_id from public.assets where id = $1` inside the same `withOrgContext` transaction and set `data.site_id` to it (null when the asset is not visible); if `data.asset_id` is null leave `site_id` untouched.
2. When the patch changes `asset_id` or `site_id`, or sets `active: true`, call `isSiteShutdown(c, site, asset)` with the values the row will have after the patch and answer `422 SITE_SHUTDOWN_ERROR` when true, as POST does.
3. Move the `buildSet` call inside the transaction after step 1 so it sees `data`.

**Siblings**: `PATCH /inspections/:id` accepts `asset_id` and `site_id` the same way (`inspections.ts:153`); no UI edits those fields after creation (`apps/app/src/components/InspectionsPanel.jsx` sends them only on create), so it is cleared, not changed. Grep to finish: `grep -n "isSiteShutdown" apps/api/src/routes` and list callers.

**Must not break**: PATCH with only `title` or `active:false` still answers 200; audit row `pm_schedule.update` still written.

**Verify**: new test: as `ownerA` create a schedule on `ASSET_A1`, PATCH `{asset_id: ASSET_A2}`, expect 200 and the returned `site_id` equal to `SITE_A2`. PATCH `{title:'x'}` expect 200 and site unchanged. As `viewerA` PATCH: 403 (existing gate, pinned). `npm run test:api`.

### TASK-1.7: Let maintenance schedules be edited and paused
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: M (1-3h)
- **Depends on**: TASK-1.5, TASK-1.6
- **Finding**: UI-16
- **Files**: `apps/app/src/lib/db/pmSchedules.js`, `apps/app/src/pages/maintenance/ScheduleModal.jsx`, `apps/app/src/pages/maintenance/schedules.jsx`, `apps/app/src/pages/Maintenance.jsx`

**Problem**: A schedule cannot be changed after it is created: wrong frequency, wrong due date or wrong assignee means archiving it and starting again. The client has no update call (`apps/app/src/lib/db/pmSchedules.js:1-13`) although `PATCH /pm-schedules/:id` exists (`apps/api/src/routes/pmSchedules.ts:91`, gated `pm:update`, accepts `title, description, frequency, estimated_hours, next_due, assignee_id, asset_id, active`).

**Fix**:
1. `pmSchedules.js`: add `export async function updatePMSchedule(id, patch) { return api.patch(\`/pm-schedules/${id}\`, patch) }`.
2. `ScheduleModal.jsx`: accept an optional `schedule` prop. When set, seed the form from it (`title`, `description`, `frequency`, `next_due` as `YYYY-MM-DD`, `assignee_id`, `asset_id`, `active`), title the modal "Edit PM schedule", show an "Active" checkbox with the helper text "Untick to pause: no new tasks are created while paused.", and on save call `updatePMSchedule(schedule.id, {...})` with the same field mapping the create path uses plus `active`. When not set, behave exactly as today.
3. `schedules.jsx`: add an "Edit" button before "Archive", shown when `canManage`, calling a new `onEdit(s)` prop.
4. `Maintenance.jsx`: add `const [editing, setEditing] = useState(null)`, pass `onEdit={setEditing}`, render `<ScheduleModal schedule={editing} .../>` when set; on save close it, toast "Schedule updated.", and call `load()`.
5. Load schedules with `listPMSchedules({ activeOnly: false })` in the `lookups` resource (`Maintenance.jsx:89`) so a paused schedule stays in the list (its "Active" column already shows Yes or No, `schedules.jsx:26-28`) and can be resumed.

**Siblings**: the `visibleTasks.length === 0 && schedules.length === 0` first-run check (`Maintenance.jsx:217`) now counts paused schedules too, which is correct (there is something to show). No other caller of `listPMSchedules`: `grep -rn "listPMSchedules" apps/app/src`.

**Must not break**: creating a schedule still shows the "first task is on the list" toast (`Maintenance.jsx:255-261`); roles without `pm:update` see no Edit.

**Verify**: manual as the seeded manager: edit a schedule's frequency and next due, save, reopen and see the new values; untick Active, save, see "No" in the Active column; tick it again. As the seeded officer: no Edit button. Screenshots per rule 16. `npm run check`, `npm run e2e`.

### TASK-1.8: Let inspection checklists be created and edited in the app
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: UI-17
- **Files**: `apps/app/src/lib/db/inspections.js`, `apps/app/src/components/InspectionTemplatesModal.jsx` (new), `apps/app/src/components/InspectionsPanel.jsx`, `apps/app/src/lib/errors.js`

**Problem**: The "Checklist" select on New Inspection lists templates of the chosen kind (`apps/app/src/components/InspectionsPanel.jsx:121-127`) and is empty on a clean instance, because only listing is wired (`apps/app/src/lib/db/inspections.js:47-49`, `listInspectionTemplates`). The API has full management: `POST /inspection-templates` (`apps/api/src/routes/inspections.ts:348`), `PATCH /inspection-templates/:id` (`:373`), `DELETE /inspection-templates/:id` (`:391`, soft delete), all gated `inspection:update`; input is `{ name, kind, description, items: string[] (max 100, each max 300 chars), active }`; a duplicate name answers `409 duplicate_name` (`:369`).

**Fix**:
1. `inspections.js`: add `createInspectionTemplate(input)` (POST), `updateInspectionTemplate(id, patch)` (PATCH), `deleteInspectionTemplate(id)` (DELETE).
2. New `InspectionTemplatesModal.jsx`, built on the shared `Modal` component used elsewhere in `apps/app/src/components` (read one existing modal first and match it): a list of templates (`listInspectionTemplates({ include_inactive: true })`) showing name, kind and item count, with "Edit" and "Delete" per row and "New checklist" at the top. The editor has: Name (required), Kind (the same options as the New Inspection kind select, `InspectionsPanel.jsx:101`), Description, Items as one text input per item with "Add item" and a remove button per item (at least one item required to save), Active checkbox. Delete asks first through `useConfirm` (`ask(...)`, as `apps/app/src/pages/admin/SitesTab.jsx:131` does): "Delete this checklist? Inspections already raised from it keep their copy."
3. `InspectionsPanel.jsx`: next to the "New inspection" button, when `can('inspection:update')` (`canReassign`, `:382`), add a secondary button "Checklists" opening the modal; on close call `load()` so the New Inspection select picks up changes.
4. In the New Inspection modal, under the Checklist select, when no template matches the chosen kind show the line "No checklist for this kind yet." and, when the caller holds `inspection:update`, the sentence "Add one under Checklists."
5. `errors.js`: add `duplicate_name: 'That name is already in use.'` only when the key is not already mapped (check first; the file has one entry per code).

**Siblings**: PM schedules also lack a checklist editor (tasks copy a checklist stamped by `generate_pm_tasks()`); that is not a finding in this audit and is out of scope. Auth for the new UI: no new endpoint is added; the three existing routes keep `inspection:update`, held by admin, supervisor, hse_officer and owner.

**Must not break**: creating an inspection without a checklist still works; an inspection already raised keeps its copied `checklist_results` when its template is edited or deleted (the API copies at creation).

**Verify**: manual as the seeded HSE officer: Checklists, New checklist "Valve walkdown", kind condition, 3 items, save; New inspection of kind condition shows it in the select and previews the 3 items; complete that inspection and see the 3 items to mark. Create a second checklist with the same name: the modal shows "That name is already in use." As the seeded officer: no "Checklists" button. Negative API check already pinned by `routeGates.test.ts`; add to `apps/api/test/assigneeCompletion.test.ts` one case: `fieldTechA1` POST `/api/inspection-templates` answers 403. Screenshots per rule 16.

### TASK-1.9: Give every notification kind a label, a switch and somewhere to go
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: UI-10
- **Files**: `apps/app/src/pages/Notifications.jsx`, `apps/app/src/lib/notificationLink.js`, `apps/app/src/pages/Defects.jsx`, `apps/app/src/lib/__tests__/notificationLink.test.js` (new)

**Problem**: Kinds the server emits that the Notifications page does not know: `approval_pending`, `approval_forwarded`, `approval_decided` (`apps/api/src/routes/approvals/direct.ts:70,77,112,153,208`, `apps/api/src/routes/approvals/matrix.ts:96,159`), `escalation` (`db/migrations/0027_site_shutdown_and_transfers.sql:590`), `low_stock` (`db/migrations/0022_parts_and_depreciation.sql:503`). They are missing from `KIND_META` (`apps/app/src/pages/Notifications.jsx:11-27`), so they show the grey "Notification" tag, and from `PREF_KINDS` (`:61-79`), so they cannot be switched off. Escalations about a defect have no "Open" button because `ROUTES` in `apps/app/src/lib/notificationLink.js:13-20` has no `defect` entry, and `apps/app/src/pages/Defects.jsx` does not read `?id=` (grep for `useSearchParams` in that file finds nothing).

**Fix**:
1. First list every kind the server can emit: `grep -rhno "kind: '[a-z_]*'" apps/api/src | sort -u` and `grep -n "notify_role_holders\|notify_users" db/migrations/*.sql`, reading the kind argument of each call. For each kind that is a notification kind and is missing from `KIND_META`, add it. The five named above are confirmed; add any other the grep shows (for example `device_offline`, `wo_critical`) with a label from this table: approval kinds "Approval", `escalation` "Escalation", `low_stock` "Stock", device kinds "Device", work order kinds "Work Order". Use the existing colour triplets (`--sl` family for information, `--sa` for attention, `--sr` for urgent: `escalation` and `low_stock` use `--sa`).
2. Add the same kinds to `PREF_KINDS` with a label and one-line description each: "Approval requests" / "A request is waiting on you"; "Approval forwarded" / "A request was passed to you"; "Approval decisions" / "A request you raised was decided"; "Escalations" / "Something overdue was escalated to you"; "Low stock" / "A part fell to its reorder level".
3. `notificationLink.js`: add `defect: (id) => \`/defects?id=${id}\`` to `ROUTES` and `defect: 'Open defect'` to `LABELS`. Do not add a route for `spare_part` (the page is not open; see TASK-4.1).
4. `Defects.jsx`: import `useSearchParams`, read `id`, and in an effect that runs once when it is present call the existing `openDetail(id)` (`:331`).
5. Add `apps/app/src/lib/__tests__/notificationLink.test.js`: `notificationHref({entity_type:'defect', entity_id:'x'})` is `/defects?id=x`; an unknown type returns null.

**Siblings**: `Approvals.jsx:443-444` and `WorkOrdersPage.jsx:45` already read `?id=`. The entity types the server writes are listed by `grep -rhno "entityType: '[a-z_]*'" apps/api/src | sort -u`; every one that has a page must be in `ROUTES`; list the result in the commit body.

**Must not break**: existing kinds keep their label and colour; a preference row for a kind unknown to the UI still loads (the list is keyed by kind).

**Verify**: `npm run test:app` (new test green). Manual: as the seeded owner raise a deferral request on a defect so an approver gets `approval_pending`; as the approver open Notifications: the row is tagged "Approval", "Open request" works, and Preferences lists "Approval requests" with working switches. Open `/defects?id=<a defect id>` directly: the detail panel opens. Screenshots per rule 16.

### TASK-1.10: Say so when a forgotten-password email cannot be sent
- **Severity**: MEDIUM
- **Category**: workflow
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: S-06
- **Files**: `apps/api/src/auth/routes.ts`, `apps/app/src/pages/ForgotPassword.jsx`, `apps/api/test/forgotPassword.test.ts` (new)

**Problem**: With no `SMTP_HOST` set in production, `sendMail` returns `{ delivered: false }` without sending (`apps/api/src/auth/mailer.ts:28-36`). `POST /auth/forgot-password` discards that result and answers `200 { ok: true }` (`apps/api/src/auth/routes.ts:142-162`), and the page then says "we've sent a link to reset your password" (`apps/app/src/pages/ForgotPassword.jsx:43-46`). The tester waits for an email that will never arrive. Admin-made resets are unaffected (the link is shown to the admin).

**Fix**:
1. `auth/routes.ts`: import `mailConfigured` from `./mailer.js`. In the forgot-password handler, when `!mailConfigured`, skip the user lookup and token issue entirely and answer `200 { ok: true, email_configured: false }`. When configured, keep the current behaviour and answer `200 { ok: true, email_configured: true }`. The answer never depends on whether the address has an account.
2. `ForgotPassword.jsx`: keep the response from `forgotPassword(email)`; when `email_configured === false` show, instead of "Check your email": heading "Email is not set up on this server" and text "A reset link cannot be emailed yet. Ask your administrator to create a reset link for you under Admin, Users." with the same "Back to sign in" button.
3. Comment in the handler: whether this server can send mail at all is not a secret and says nothing about any one address.

**Siblings**: invite and admin reset already report `email_sent` and show the link (`apps/api/src/routes/orgMembers.ts:158,300`). `GET /notifications/email-status` (`apps/api/src/routes/notifications.ts:88`) is the signed-in equivalent. `apps/admin` has no forgot-password page of its own: `grep -rn "forgot" apps/admin/src`.

**Must not break**: the response for a registered and an unregistered address is byte-identical (no account enumeration); the per-IP limiter on the route stays.

**Verify**: new test (the test environment has no SMTP): POST with `USERS.ownerA.email` and with `nobody@example.com`; both answer 200 with identical bodies `{ ok: true, email_configured: false }`; count rows for the owner's reset tokens before and after through `withClient` (table used by `issueToken` in `apps/api/src/auth/tokens.ts`) and expect no new row. Manual: on the dev app with no SMTP, submit the form and see the new message. Screenshots per rule 16.

### TASK-1.11: Enforce the forced password change on the server
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: S-08 (also the server half of S-01's remainder)
- **Files**: `apps/api/src/auth/jwt.ts`, `apps/api/src/auth/routes.ts`, `apps/api/src/middleware/requirePasswordChanged.ts` (new), `apps/api/src/routes/index.ts`, `apps/api/src/routes/admin/index.ts`, `apps/app/src/lib/errors.js`, `apps/api/test/forcedPasswordChange.test.ts` (new)

**Problem**: `must_change_password` is returned by login and `/auth/me` (`apps/api/src/auth/routes.ts:84,132`) and acted on only in the browser (`apps/app/src/App.jsx:101-118`, `gate` and `postAuthPath`). No middleware checks it. A token obtained with a temporary or published password (an invite's, or the two evaluation accounts flagged by migration 0033) can call every API route its role allows, straight from a script, without ever choosing a new password. Both evaluation accounts are owners.

**Fix**:
1. `jwt.ts`: add `must_change_password?: boolean` to `AccessClaims`. In `signAccessToken` include `mcp: true` in the payload only when it is true. In `verifyAccessToken` return `must_change_password: payload.mcp === true`.
2. `auth/routes.ts`, `issueSession`: accept `user: { id, email, must_change_password?: boolean }` and pass `must_change_password: user.must_change_password === true` to `signAccessToken`. Login already selects the column (`:66`). In `/refresh` add `must_change_password` to the select at `:101`. In `/change-password` pass `must_change_password: false` explicitly (`:214`).
3. New `requirePasswordChanged.ts` exporting a named function `requirePasswordChanged(req, res, next)`: when `req.claims?.must_change_password` answer `403 { error: 'password_change_required' }`, otherwise `next()`. Comment: the browser already sends such a user to the change screen; this stops the same token being used directly against the API.
4. `routes/index.ts:53`: `apiRouter.use(requireAuth, requirePasswordChanged, requireOrg, requireActiveMembership)`.
5. `routes/admin/index.ts:20`: `adminRouter.use(requireAuth, requirePasswordChanged, requirePlatformAdmin())`.
6. `apps/app/src/lib/errors.js`: add `password_change_required: 'Choose a new password before continuing.'`.
7. Everything under `/api/auth` stays reachable with a flagged token (it is mounted before the gate, `routes/index.ts:44`): `/auth/me`, `/auth/change-password`, `/auth/logout`, `/auth/refresh`.

**Siblings**: `/admin/me` is mounted before the admin gate on purpose (`routes/admin/index.ts:19`) and stays open. `apps/api/test/gateOnce.test.ts` asserts how often the tenant gate runs; run it and adjust only its expectation of the middleware list when it names the stack. Known limit, state it in the changelog entry: a token issued before the flag was set (an account flagged by 0033 while signed in) is not flagged until its next refresh, at most 60 minutes.

**Must not break**: a normal user's requests are unchanged; the forced-change screen still works end to end (login, change password, land on the dashboard with the new token returned by `/auth/change-password`); `apps/app/src/lib/__tests__/AuthContext.test.jsx` stays green.

**Verify**: new test: insert a user with `must_change_password = true` and an active `officer` membership in `ORG_A` through `withClient` (hash the fixture password with `argon2` as `fixtures.ts` does). Log in through `/api/auth/login`. Then: `GET /api/assets` answers 403 `password_change_required`; `GET /api/auth/me` answers 200; `POST /api/auth/change-password` answers 200 with an `accessToken`; `GET /api/assets` with that new token answers 200. Mutation check: remove `requirePasswordChanged` from `routes/index.ts`, confirm the first assertion goes red, restore.

## Wave 2: Remaining security

### TASK-2.1: Refuse to run the dev seed against a production database
- **Severity**: HIGH
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: S-02
- **Files**: `scripts/seed-dev.mjs`, `README.md`

**Problem**: `scripts/seed-dev.mjs` creates an owner, a platform superadmin and one user per role with one password printed in its own header (`scripts/seed-dev.mjs:12-15,47-48`). Its only protection is a console banner (`:25-27`). It is baked into the API image (`apps/api/Dockerfile:18`, `COPY scripts ./scripts`), whose environment is `NODE_ENV=production` (`apps/api/Dockerfile:7`), so one mistyped `docker compose run` on a client host creates known-password accounts for every role. Whether that has happened on the NGML host is owner action 2.

**Fix**:
1. At the top of `seed-dev.mjs`, after the banner and before any connection: when `process.env.NODE_ENV === 'production'`, print "Refusing to run: this is the development seed and NODE_ENV is production. It creates accounts with a published password." and `process.exit(1)`.
2. After `connectionString` is read: parse it with `new URL(connectionString)`; when the host is not one of `localhost`, `127.0.0.1`, `::1`, `postgres` and `process.env.SEED_DEV_ALLOW_REMOTE !== '1'`, print "Refusing to run against <host>. This seed is for a local development database." and exit 1.
3. `README.md:14`: add to the line's comment that the script refuses production and non-local databases.
4. No override exists for the production refusal, on purpose; say so in a comment.

**Siblings**: `scripts/e2e-db.mjs:36` runs the seed against a local database with its own env; confirm it does not set `NODE_ENV=production` (read the `env` object it builds) and that its host is local. `scripts/provision.mjs` is the client path and creates random temporary passwords; unchanged. Grep to finish: `grep -rn "seed-dev" --include=*.mjs --include=*.json --include=*.yml --include=*.md . --exclude-dir=node_modules` and list callers.

**Must not break**: `npm run seed:dev` on a developer machine; `npm run e2e` locally and in CI (Postgres service on `localhost`, `.github/workflows/check.yml:45-67`).

**Verify**: `NODE_ENV=production node scripts/seed-dev.mjs` exits 1 with the message and creates nothing; `DATABASE_URL_OWNER=postgres://x:y@db.example.com/z node scripts/seed-dev.mjs` exits 1; `npm run e2e` still passes.

### TASK-2.2: Take the published evaluation password out of the UAT notes
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none (decision Q8, recommended option a)
- **Finding**: S-01 (remainder)
- **Files**: `docs/uat/round-1-results.md`, `docs/uat/round-2-results.md`, `docs/uat/round-3-results.md`, `uat/round-1.json`, `uat/round-2.json`, `uat/round-3.json`, `uat/uat.html`, `docs/SECURITY.md`

**Problem**: The shared password of the two evaluation accounts created by `db/migrations/0019_ngml_evaluation_accounts.sql` is printed in tracked files outside the migration: `docs/uat/round-1-results.md:83,238`, `docs/uat/round-2-results.md:242`, `docs/uat/round-3-results.md:166`, `uat/round-1.json:66,144,150`, `uat/round-2.json:66,201`, `uat/round-3.json:61`, and `uat/uat.html:561-565,2611-2612`. Find them all with `grep -rn "paul.o@ngml.com" docs uat` and read each hit's line. Migration 0033 (4f8a19f) forces a change at next sign-in when the published password is still in place, so the value is about to be worthless; leaving it in the notes still invites reuse and reads badly to a client. The comment in 0019 itself (`:17-18`) is left alone under rule 3.

**Fix**:
1. In every file listed, replace the password text with `[removed: see migration 0033]`. Replace only that token; keep every other character of each line.
2. `uat/*.json`: after editing, confirm each still parses (`node -e "JSON.parse(require('fs').readFileSync('uat/round-1.json','utf8'))"` for each).
3. `docs/SECURITY.md`: add a short section "Evaluation accounts" stating: 0019 created two accounts with a shared password that is in git history; 0033 makes each choose a private password at next sign-in; the server refuses API use until they do (TASK-1.11); how to check on a host (the query in owner action 4).
4. Do not touch `db/migrations/0019_*.sql` or `0033_*.sql`.

**Siblings**: the dev-seed password in `docs/uat/round-*-results.md` tables and `scripts/seed-dev.mjs` is a development fixture, guarded by TASK-2.1 and owner action 2; leave it. Grep to finish: `grep -rn "<the password>" . --exclude-dir=node_modules --exclude-dir=.git` must return only `db/migrations/0019_ngml_evaluation_accounts.sql`.

**Must not break**: `uat/uat.html` still opens and renders; JSON files parse.

**Verify**: the grep in Siblings returns exactly one file; the three JSON parse commands exit 0; `git diff --stat` lists only the files named above.

### TASK-2.3: Lock sign-in for an address after repeated wrong passwords
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: M (1-3h)
- **Depends on**: none (decision Q2, recommended option a)
- **Finding**: S-04
- **Files**: `db/migrations/<NEXT>_login_attempts.sql` (new), `apps/api/src/auth/routes.ts`, `apps/api/src/auth/lockout.ts` (new), `apps/api/src/routes/orgMembers.ts`, `apps/app/src/lib/errors.js`, `apps/api/test/loginLockout.test.ts` (new)

**Problem**: The login handler (`apps/api/src/auth/routes.ts:60-89`) has no per-account brake. The only limit is per IP (`loginLimiter`, `:44`, 10 failures per 15 minutes), so guesses spread over many addresses are unlimited. `docs/uat/round-1-results.md:255-256` records seven wrong passwords in a row with no lockout.

**Fix**:
1. Migration `<NEXT>_login_attempts.sql`: `create table public.login_attempts (email text primary key, failed_count int not null default 0, last_failed_at timestamptz, locked_until timestamptz);` then `alter table public.login_attempts enable row level security;` with no policy and no grant to `assetcore_app`. Authorization spec: the table is read and written only through the owner pool by the auth router; the runtime role has no access at all (SELECT, INSERT, UPDATE, DELETE all denied by absence of grant). Header comment in the repo's style explaining why it is keyed by the typed address and not by user id: a lock that only real accounts can trigger would tell an attacker which addresses exist.
2. `auth/lockout.ts` (all queries on `ownerPool`), constants `MAX_FAILURES = 10`, `LOCK_MINUTES = 15`:
   - `isLocked(email)`: true when a row for `lower(email)` has `locked_until > now()`; returns the seconds left.
   - `recordFailure(email)`: upsert on `lower(email)`: when `last_failed_at` is older than 15 minutes reset `failed_count` to 1, otherwise add 1; set `last_failed_at = now()`; when the new count reaches `MAX_FAILURES` set `locked_until = now() + interval '15 minutes'` and `failed_count = 0`.
   - `clearFailures(email)`: delete the row.
3. `auth/routes.ts` login: after the zod parse, `isLocked(email)`: when locked answer `429 { error: 'too_many_attempts', retry_after_seconds: <seconds left> }` without checking the password. On a wrong password or unknown address call `recordFailure(email)` before the 401. On success call `clearFailures(email)`.
4. `/auth/reset-password` (`:166-187`): after a successful reset, `clearFailures` for that user's email (select it in the same transaction). `orgMembers.ts` admin reset (`:281-301`): `clearFailures(out.email)` after the token is issued, so an admin can release a locked tester at once.
5. `apps/app/src/lib/errors.js`: confirm `too_many_attempts` already has a sentence (the per-IP limiter uses the same code); reuse it.
6. Do not switch the lock off under `NODE_ENV=test` (the per-IP limiter is raised there, `auth/routes.ts:31,44`; this lock is not, because the test below needs it). No existing test fails a fixture user's password ten times: confirm with `grep -rn "invalid_credentials" apps/api/test`.

**Siblings**: `/auth/change-password` verifies the current password for a signed-in user (`:198`): not a guessing surface for outsiders; unchanged. The platform console signs in through the same `/api/auth/login`: covered. Grep to finish: `grep -rn "verifyPassword(" apps/api/src` and list call sites.

**Must not break**: a correct sign-in before the tenth failure works and clears the count; the response for an unknown address and a wrong password stay identical (401 `invalid_credentials`) until the lock, and identical (429) after it; `apps/api/test/trustProxy.test.ts` stays green.

**Verify**: new test using a dedicated address created in the test (not a shared fixture): 9 wrong passwords answer 401; the correct password then answers 200; then 10 wrong answer 401 and the 11th attempt with the correct password answers 429 `too_many_attempts`; the same sequence for `nobody-<suffix>@example.com` answers 401 ten times then 429 (same shape, no enumeration); set `locked_until` to the past through `withClient` and the correct password answers 200. As `assetcore_app` (the `pool` export in `apps/api/src/db.ts`) `select * from public.login_attempts` fails with permission denied. Mutation check: remove the `isLocked` call, confirm the 429 assertion goes red, restore. Apply the migration locally with `npm run migrate` against the dev database and confirm `scripts/migrate.mjs` reports it applied.

### TASK-2.4: Stop showing a reset link the email already delivered
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none (decision Q3, recommended option a)
- **Finding**: S-07
- **Files**: `apps/api/src/routes/orgMembers.ts`, `apps/app/src/pages/admin/UsersTab.jsx`, `apps/app/src/lib/errors.js`, `apps/api/test/resetLink.test.ts` (new)

**Problem**: `POST /org/members/:id/reset-password` returns the live link in its response whether or not the email was delivered: `res.json({ action_link: link, email_sent: sent.delivered })` (`apps/api/src/routes/orgMembers.ts:281-301`). The only role check is that a non-owner cannot reset an owner (`:290`). An Admin can therefore reset a Managing Director's or another Admin's password, read the link from the response, set a password and sign in as that person, for example to approve their own request, which the approval inbox otherwise blocks (`apps/api/src/routes/approvals/read.ts:24-26`).

**Fix**:
1. In the handler, after `sendMail`: when `sent.delivered` answer `{ action_link: null, email_sent: true }`.
2. When not delivered: when `isOwner(req)` answer `{ action_link: link, email_sent: false }`; otherwise answer `409 { error: 'email_not_delivered' }`. The token stays issued and expires unused in one hour.
3. Move the role decision before the token is issued so a non-owner on a server with no mail relay gets the 409 without a token being created: import `mailConfigured` from `../auth/mailer.js`; when `!mailConfigured && !isOwner(req)` return `fail(409, 'email_not_delivered')` inside the transaction before `issueToken`.
4. `UsersTab.jsx`: where the reset result is handled (grep `action_link` in the file), show the link dialog only when `action_link` is present; when `email_sent` and no link, toast "Reset email sent to <email>."
5. `errors.js`: `email_not_delivered: 'The reset email could not be sent. Ask a System Admin to create the link, or set up email for this server.'`.

**Siblings**: invite (`orgMembers.ts:97-159`) also returns `invite_link` when emailed. It is for a brand-new account that has never signed in, and creating accounts is already what `user:manage` means; apply only step 1's rule to it: return `invite_link: null` when `emailSent` is true, and keep returning it when not delivered (an invite must be usable without email). Update `UsersTab.jsx:122-123` accordingly: with no link and `email_sent` true, toast "Invite sent to <email>."; with no link and `email_sent` false (an existing account was attached, `orgMembers.ts:109-116`), toast "<email> already had an account and was added to the organisation. No email was sent." (this also closes the first half of UI-26). The platform console reset is TASK-2.8.

**Must not break**: with no SMTP, a System Admin can still invite and reset by handing over the link; with SMTP, emails still go out.

**Verify**: new test (no SMTP in tests): as `ownerA` reset `viewerA`'s membership: 200 with a non-null `action_link`. Promote a throwaway member to `admin` through `withClient`, sign in as them, reset `viewerA`: 409 `email_not_delivered`, and no new reset token row for `viewerA` was created by that call. Mutation check: remove the `!isOwner(req)` branch, confirm the 409 assertion goes red, restore. The delivered path is covered by a unit-level check: mock `sendMail` to return `{ delivered: true }` (as `apps/api/test/mailer.test.ts` or `inspectionRepeatAndEmail.test.ts` does; read how they stub mail first) and expect `action_link` null.

### TASK-2.5: Keep defects and risks inside a member's sites
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: M (1-3h)
- **Depends on**: none (decision Q4, recommended option)
- **Finding**: S-05
- **Files**: `db/migrations/<NEXT>_site_scope_defects_risks.sql` (new), `apps/api/test/siteScopeIntegrity.test.ts` (new)

**Problem**: Site restriction is enforced by row-level security on assets, work orders, inspections, PM, licences and devices (`db/migrations/0004_locations_rbac.sql`, the `alter policy` block using `current_site_ids()`). Tables added later are organisation-scoped only: `create policy defects_all on public.defects for all using (org_id = current_org_id())` (`db/migrations/0023_defects_and_governance.sql:411-412`) and `risk_assessments_all` (`db/migrations/0024_risk_audits_currency.sql:244-245`). Both tables have `site_id` and `asset_id` columns (`0023:31`, `0024:45`). The routes add no site predicate (`apps/api/src/routes/defects.ts:71`, `apps/api/src/routes/risks.ts:77`). A member restricted to Site A sees every site's defects and risks in lists, stats and exports. If NGML tests "user limited to one site", this is where it visibly fails.

**Fix**:
1. New migration `<NEXT>_site_scope_defects_risks.sql`, with a header comment in the repo's style.
2. Backfill: `update public.defects d set site_id = a.site_id from public.assets a where d.site_id is null and d.asset_id = a.id;` and the same for `public.risk_assessments`.
3. For each of the two tables, `alter policy <name> on public.<table>` with this predicate in both `using` and `with check`:
   `org_id = current_org_id() and (current_site_ids() is null or site_id = any(current_site_ids()) or (site_id is null and asset_id is null) or (site_id is null and exists (select 1 from public.assets a where a.id = <table>.asset_id)))`
   The `assets` subquery is itself filtered by the caller's site scope, so it is true only for an asset the caller can see. A record with no site and no asset is organisation-wide (decision Q4, the `maintenance_events` rule).
4. No route change. No grant change.

**Siblings**: TASK-2.6 covers audit findings, depreciation and transfers. `asset_activity` and `audit_log` are organisation-scoped on purpose and the asset activity routes check asset visibility first (`apps/api/src/routes/assets/core.ts:160-175,243-247`): cleared. Approvals, spare parts, stock, work-order parts and tasks: see Deferred. Health scoring reads defects and risks per asset (`apps/api/src/healthService.ts:73`) inside the caller's context: a scoped caller only rescoring assets they can see reads only their defects; confirm by running `apps/api/test/health.test.ts`. Grep to finish: `grep -n "create policy" db/migrations/*.sql | grep -v current_site_ids` and list every policy still organisation-only, with a one-line reason each, in the commit body.

**Must not break**: unscoped members (owner, manager with no scope) see everything as before; a scoped member can still create a defect or risk on an asset in their site and gets the row back (`insert ... returning` passes the same predicate); jobs that run as the owner role are unaffected.

**Verify**: new test. As `ownerA` create a defect on `ASSET_A1` and one on `ASSET_A2`, and a risk on each. As `fieldTechA1` (scoped to `SITE_A1`): `GET /api/defects` contains the first and not the second; `GET /api/defects/<second id>` answers 404; `GET /api/risks` likewise; `POST /api/defects` on `ASSET_A1` answers 201. As `hseOfficerA1` (scoped to `SITE_A1`): `PATCH /api/defects/<second id>` answers 404 and `POST /api/risks` with `asset_id: ASSET_A2` answers 403. Mutation check: in the local test database run the policy back to `using (org_id = current_org_id())` by commenting the `alter policy` for defects in the migration and re-running the suite on a fresh database, confirm the test goes red, restore. Run `npm run test:api` in full (exports, analytics and integrity suites read these tables).

### TASK-2.6: Keep audit findings, depreciation and transfers inside a member's sites
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: M (1-3h)
- **Depends on**: TASK-2.5
- **Finding**: S-05
- **Files**: `db/migrations/<NEXT>_site_scope_asset_linked.sql` (new), `apps/api/test/siteScopeIntegrity.test.ts`

**Problem**: Same gap as TASK-2.5 on tables that hang off an asset or an audit: `audit_findings_all` on `public.compliance_audit_findings` (`db/migrations/0024_risk_audits_currency.sql:246-247`), `dep_schedules_all` and `dep_entries_all` (`db/migrations/0022_parts_and_depreciation.sql:543-546`), `asset_transfers_sel` (`db/migrations/0027_site_shutdown_and_transfers.sql:84-85`). All use `org_id = current_org_id()` only, so a site-restricted member reads other sites' audit findings, book values and transfer history.

**Fix**:
1. First step, verify the premise (column names were not confirmed at plan time): in psql on the local dev database run `\d public.compliance_audit_findings`, `\d public.depreciation_schedules`, `\d public.depreciation_entries`, `\d public.asset_transfers` and note the column that links each to its parent (expected: `audit_id`, `asset_id`, `schedule_id`, `asset_id`). If a table has no such column, stop and ask; do not guess.
2. New migration `<NEXT>_site_scope_asset_linked.sql` altering each policy so the row is visible only when its parent is visible to the caller, relying on the parent's own row-level security:
   - `compliance_audit_findings`: `org_id = current_org_id() and exists (select 1 from public.compliance_audits ca where ca.id = compliance_audit_findings.audit_id)`
   - `depreciation_schedules`: `org_id = current_org_id() and exists (select 1 from public.assets a where a.id = depreciation_schedules.asset_id)`
   - `depreciation_entries`: `org_id = current_org_id() and exists (select 1 from public.depreciation_schedules s where s.id = depreciation_entries.schedule_id)`
   - `asset_transfers` select policy: `org_id = current_org_id() and exists (select 1 from public.assets a where a.id = asset_transfers.asset_id)`
   Apply the predicate to `using` and, for the `for all` policies, to `with check` too. Leave `asset_transfers_ins` as it is: a transfer moves an asset out of the caller's site, and the insert is made by `apps/api/src/services/assetTransfer.ts` after its own checks.
3. No route change.

**Siblings**: a transferred asset is no longer visible to its old site's members, so they lose sight of that transfer row; that is the intended reading of "what happened at my sites now". Depreciation posting is owner-only and unscoped. Grep to finish: same policy grep as TASK-2.5; update the list.

**Must not break**: `apps/api/test/depreciation.test.ts`, `depreciationParity.test.ts`, `compliance.test.ts`, `siteShutdownAndTransfer.test.ts`, `exports.test.ts` stay green; the Depreciation page loads for unscoped roles.

**Verify**: extend `siteScopeIntegrity.test.ts`: as `ownerA` create a depreciation schedule on `ASSET_A2` (read `apps/api/test/depreciation.test.ts` for the request shape); `hseOfficerA1` is scoped to `SITE_A1` but lacks `depreciation:read`, so for this check grant a throwaway `manager` membership scoped to `[SITE_A1]` through `withClient`, sign in as them, and expect `GET /api/depreciation/schedules` (the list route in `apps/api/src/routes/depreciation.ts`; grep `depreciationRouter.get`) not to contain the `ASSET_A2` schedule. Same member: the transfer history request for `ASSET_A2` (the route above `:211` in `apps/api/src/routes/assets/core.ts`, which checks asset visibility first) returns no transfer rows. Mutation check as in TASK-2.5 for one policy. Full `npm run test:api`.

### TASK-2.7: Send security headers with both web apps
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: M (1-3h)
- **Depends on**: none (decision Q6)
- **Finding**: S-09
- **Files**: `deploy/nginx/nginx.conf`, `docs/SECURITY.md`

**Problem**: nginx serves both single-page apps with no security headers (`deploy/nginx/nginx.conf:16-44`): no `Content-Security-Policy`, no frame protection, no `Strict-Transport-Security`, no `X-Content-Type-Options`, no `Referrer-Policy`. `helmet()` covers API responses only (`apps/api/src/app.ts:24`). The access token is in `localStorage` (`apps/app/src/lib/apiClient.js:5-16`), so any injected script can read it, and the app can be framed by another site. Reset and invite tokens travel in the page URL (`/reset-password?token=`), so they land in the nginx access log.

**Fix**:
1. In the `server { listen 443 ssl; ... }` block add, at server level, each with `always`:
   - `add_header X-Content-Type-Options "nosniff" always;`
   - `add_header X-Frame-Options "DENY" always;`
   - `add_header Referrer-Policy "strict-origin-when-cross-origin" always;`
   - `add_header Strict-Transport-Security "max-age=31536000" always;`
   - the policy header below.
2. Policy value: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`. Reasons to keep in a comment: styles are inline `style=` attributes throughout the app; map tiles load from a configurable https host (`VITE_MAP_TILE_URL`, default OpenStreetMap, `apps/app/src/components/AssetMap.jsx:25`); photos and documents are shown from `blob:` URLs (`apiClient.js` `blobUrl`).
3. Header name, fixed rule (decision Q6): when this session can run Docker, send it as `Content-Security-Policy` and do the browser check in Verify before committing. When this session cannot run Docker, send it as `Content-Security-Policy-Report-Only`, say so in the commit body and in the wave report, and add a line to `OUT-OF-SCOPE.md` "switch CSP to enforcing after a browser check".
4. nginx drops server-level `add_header` in any `location` that has its own `add_header`. No location has one today; add a comment saying so above the block.
5. Add `location = /reset-password { access_log off; try_files /index.html =404; }` so a token in the query string is not written to the access log. The page is the SPA entry, exactly what `location /` already serves for that path.
6. `docs/SECURITY.md`: list the headers and the reason for each `'unsafe-inline'` and `https:` allowance.

**Siblings**: the port 80 server only redirects; no headers needed. `server_name` and certificate paths hardcode `myassetcore.com` (`nginx.conf:5,18,20-21`): unchanged here, noted in Deferred. The `/admin/` location inherits the server-level headers.

**Must not break**: the app loads, signs in, shows the asset map with tiles, shows an uploaded photo, downloads an export, and scans a tag (camera) under the policy; the platform console loads.

**Verify**: `docker run --rm -v "$PWD/deploy/nginx/nginx.conf:/etc/nginx/conf.d/default.conf:ro" nginx:1.27-alpine nginx -t` fails only on the missing certificate files; to test fully, build both apps (`npm run build`), copy the conf to the scratch directory with the two `ssl_certificate` lines pointed at a self-signed pair generated there, run the container serving `apps/app/dist` and `apps/admin/dist` with `/api/` proxied to the local dev API, then in a browser: open the dashboard, asset map, an asset with a photo, Scan, Export download, and the console; the browser console shows no "Refused to load" or "violates the following Content Security Policy" message. `curl -skI https://localhost/ | grep -i -E "content-security|x-frame|strict-transport|nosniff|referrer"` shows all five. Mutation check: remove the `X-Frame-Options` line, confirm the curl check misses it, restore.

### TASK-2.8: Send platform-console resets to the account's own address, and allow an IP allow-list
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: M (1-3h)
- **Depends on**: none (decision Q7, recommended option a)
- **Finding**: S-11
- **Files**: `apps/api/src/routes/admin/users.ts`, `deploy/nginx/nginx.conf`, `deploy/nginx/admin-allow.conf` (new), `deploy/nginx/Dockerfile`, `docs/DEPLOYMENT.md`, `apps/api/test/platformReset.test.ts` (new)

**Problem**: `POST /admin/users/:userId/reset-password` takes the destination address from the request body and mails the reset link there: `const { email } = req.body ?? {}` then `sendMail({ to: email, ... })` (`apps/api/src/routes/admin/users.ts:63-78`). A platform operator (or anyone holding a platform operator's token) can have any tenant user's reset link sent to any mailbox, and the link also comes back in the response. The console itself is served at `/admin/` on the same public host with no network restriction (`deploy/nginx/nginx.conf:31-34`).

**Fix**:
1. `admin/users.ts`: ignore the body. Read `select email, status from public.users where id = $1` for `req.params.userId`; answer 404 `not_found` when missing. Mail the link to that stored address only. Return `{ action_link: sent.delivered ? null : link, email_sent: sent.delivered }` (same rule as TASK-2.4 step 1; platform operators are the vendor's staff and keep the on-screen link when mail is not set up).
2. Find the console's caller: `grep -rn "reset-password" apps/admin/src`; stop sending `email`, and show the link only when `action_link` is present, otherwise "Reset email sent."
3. New `deploy/nginx/admin-allow.conf` containing the single line `allow all;` and a comment: "To restrict the platform console, replace with one `allow <address>;` per permitted address followed by `deny all;`."
4. `nginx.conf`, inside `location /admin/`: `include /etc/nginx/admin-allow.conf;`. Add a `location /api/admin/ { include /etc/nginx/admin-allow.conf; proxy_pass http://api:8787; ...same four proxy_set_header lines as /api/... }` block before `location /api/` so the console's API follows the same list.
5. `deploy/nginx/Dockerfile`: `COPY deploy/nginx/admin-allow.conf /etc/nginx/admin-allow.conf`.
6. `docs/DEPLOYMENT.md`: a short section "Restricting the platform console" (edit the file, rebuild the nginx image).

**Siblings**: `setMembershipStatus` in the same file (`admin/users.ts:31-59`) takes no free-text destination: cleared. `apps/api/src/routes/admin/support.ts` and `admins.ts`: grep `sendMail(` under `apps/api/src/routes/admin` and confirm no other call takes a body-supplied address; list the result.

**Must not break**: with the default `allow all;` nothing changes on any host until the owner edits the file; platform sign-in (`/api/auth/login`) is outside `/api/admin/` and stays public.

**Verify**: new test: sign in as a platform admin (read `apps/api/test` for an existing platform-admin fixture or how `requirePlatformAdmin` is satisfied in tests; `grep -rn "platform_admins" apps/api/test`), POST the reset for `viewerA` with body `{ email: 'attacker@example.com' }`, and assert through a `sendMail` stub (same stubbing approach as TASK-2.4) that the recipient is `viewerA`'s stored address. Unknown user id: 404. Mutation check: restore `to: email` from the body, confirm red, restore. nginx: `nginx -t` in the container as in TASK-2.7.

### TASK-2.9: Show licence fee, contract and notes to the System Admin only
- **Severity**: LOW
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: S-12
- **Files**: `apps/api/src/routes/licence.ts`, `apps/api/test/licenceFields.test.ts` (new)

**Problem**: `GET /licence` has no capability gate (it feeds the banner every member sees) and returns every column to every member, a Viewer included: `annual_fee_cents`, `contract_ref` and the vendor's free-text `notes` (`apps/api/src/routes/licence.ts:10-19`). The banner uses only `expires_at` (`apps/app/src/components/LicenceBanner.jsx:24`); the Settings licence card uses `licensed_to`, `contract_ref`, `expires_at`, `seats` (`apps/app/src/pages/Settings.jsx:142-170`).

**Fix**:
1. In the handler, after the query: when `!isOwner(req)` (from `../claims.js`) set `annual_fee_cents`, `currency`, `contract_ref` and `notes` to `null` on the row before `res.json`. A null row stays null.
2. Comment: the banner needs the dates; what the organisation pays and the vendor's notes are the System Admin's business.

**Siblings**: the Settings card already hides the contract line when `contract_ref` is empty (`Settings.jsx:157`). The platform console reads licence data through `/admin/licence`, behind the platform gate: unchanged. `GET /org` returns organisation settings to every member; no fee or contract field there (`grep -n "select" apps/api/src/routes/org.ts`).

**Must not break**: `LicenceBanner` for every role; the route stays on the `OPEN_TO_ANY_MEMBER` list in `routeGates.test.ts`.

**Verify**: new test: write a licence row through `withClient` (`insert into public.licence_info (...)` with a fee, contract and notes; read `scripts/provision.mjs` for the columns; delete it in `afterAll`). As `viewerA`: `annual_fee_cents`, `contract_ref`, `notes` are null and `expires_at` is present. As `ownerA`: all present. Mutation check: remove the `isOwner` branch, confirm red, restore.

### TASK-2.10: Move file uploads to multer 2
- **Severity**: LOW
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: S-13
- **Files**: `apps/api/package.json`, `package-lock.json`

**Problem**: `multer` is pinned at `^1.4.5-lts.1` (`apps/api/package.json:30`; installed 1.4.5-lts.2). The 1.x line has published denial-of-service advisories fixed only in 2.x. Upload routes are authenticated and capability-gated, which limits who can try.

**Fix**:
1. First step, verify the premise (compatibility was not run at plan time): `npm view multer version` and read the 2.x changelog for breaking changes against what `apps/api/src/files.ts` uses: `multer.diskStorage` (`:17`), `multer({ storage, limits: { fileSize } })` (`:29`), `.single(field)`, `multer.MulterError` with code `LIMIT_FILE_SIZE` (`:39`). If any of the four changed shape, stop and ask.
2. `npm install multer@^2 -w @assetcore/api` and `npm install -D @types/multer@^2 -w @assetcore/api` (when `npm view @types/multer versions` shows no 2.x, keep the current types and say so in the commit body).
3. Run `npm audit --omit=dev` and paste the summary line into the commit body.

**Siblings**: no other package is upgraded in this plan (rule 14). A CI `npm audit` step is in Deferred.

**Must not break**: every upload route (asset photos and documents, work order attachments, inspection and maintenance reports, licence documents); the 25 MB limit and its `file_too_large` answer.

**Verify**: `npm run typecheck`, then `npm run test:api` with `apps/api/test/uploads.test.ts` green (it covers size limit, type sniffing and the stored path). `npm ls multer` shows a single 2.x.

### TASK-2.11: Keep read-only roles from writing to an asset's timeline
- **Severity**: LOW
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none (decision Q5, recommended option a)
- **Finding**: S-16
- **Files**: `packages/rbac/index.js`, `packages/rbac/index.d.ts`, `apps/api/src/routes/assets/core.ts`, `apps/api/test/routeGates.test.ts`, `apps/api/test/rbac.test.ts`, the asset detail component that renders the comment box

**Problem**: `POST /assets/:id/activity` has no capability gate: "Any active member may log a comment/note on an asset's timeline" (`apps/api/src/routes/assets/core.ts:238-258`), and it is on the open list (`apps/api/test/routeGates.test.ts:16`). Auditor and Viewer are described as read-only (`packages/rbac/index.js:243-250`) yet can write to every visible asset's history.

**Fix**:
1. `packages/rbac/index.js`: export `canWriteAnything(roleKey, extraCaps = [])`: true when the role's list includes `'*'`, or any capability in the role's list or in `extraCaps` does not end with `':read'` and is not `'*:read'`. Add its type to `index.d.ts`.
2. `assets/core.ts`: in the handler, before the insert, `if (!canWriteAnything(effectiveRole(req), effectiveCaps(req))) return res.status(403).json({ error: 'forbidden' })` (import both helpers from `../../claims.js`).
3. `routeGates.test.ts:16`: change the reason to "commenting on an asset the caller can see; refused in the handler for roles with no write capability".
4. UI: find the comment box (`grep -rn "addAssetActivity\|/activity" apps/app/src`), and hide the input when `!canWriteAnything(roleKey, extraCaps)` using the values `useCan` or `useAuth` already expose (read `apps/app/src/lib/rbac.js` for how the app re-exports `packages/rbac`; add the re-export there).

**Siblings**: work order comments are gated `wo:update`. `PATCH /profile` and notification routes are the caller's own data: cleared. Grep to finish: walk the open list in `routeGates.test.ts:11-42` and confirm every non-GET entry is own-data only; list them in the commit body.

**Must not break**: Officer (holds `wo:update`) and every other operational role can still comment; a Viewer granted any write capability per user can comment.

**Verify**: in `apps/api/test/rbac.test.ts` add unit cases for `canWriteAnything` (viewer false, auditor false, officer true, managing_director true, viewer with extra cap `defect:create` true). API test (add to `assets.test.ts`): `viewerA` POST `/api/assets/<ASSET_A1>/activity` answers 403; `fieldTechA1` answers 201. Mutation check: remove the guard, confirm red, restore.

### TASK-2.12: Sign out every open tab when one signs out
- **Severity**: MEDIUM
- **Category**: security
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: NEW-02
- **Files**: `apps/app/src/lib/apiClient.js`, `apps/admin/src/lib/apiClient.js` (same pattern; confirm the path with `grep -rn "ac_access_token\|TOKEN_KEY" apps/admin/src`), `apps/app/src/lib/__tests__/apiClient.test.js`

**Problem**: Checked at plan time. The access token is a 60 minute JWT (`JWT_ACCESS_TTL` default `'60m'`, `apps/api/src/config.ts:10`; `deploy/.env.deploy.example:23`). It is kept in `localStorage` under `ac_access_token` and also in a module variable read once at load: `let accessToken = localStorage.getItem(TOKEN_KEY) || null` (`apps/app/src/lib/apiClient.js:5-6`). Sign-out in the tab that signs out does clear it: `signOut` calls `/auth/logout` then `setAccessToken(null)` (`apps/app/src/lib/auth.js:92-95`), and a failed refresh clears it too (`apiClient.js:43`). The real defect is across tabs: nothing listens for the `storage` event (`grep -rn "addEventListener('storage'" apps/app/src apps/admin/src` finds nothing), so a second tab keeps its in-memory copy after the first tab signs out, and keeps working, reads and writes, until that copy expires (up to 60 minutes): `POST /auth/logout` only consumes the refresh cookie (`apps/api/src/auth/routes.ts:112-117`) and the JWT is not revocable. On a shared control-room PC, "Sign out" in one tab leaves the app open in the other. The same happens in reverse on sign-in: a second tab keeps the previous user's token.

**Fix**:
1. In `apiClient.js`, after the `listeners` set: `window.addEventListener('storage', (e) => { if (e.key !== TOKEN_KEY) return; accessToken = e.newValue || null; listeners.forEach((fn) => fn(accessToken)) })`. Do not call `setAccessToken` here (it would write `localStorage` again and echo the event).
2. Comment: another tab signed out or signed in; this tab must not go on using the token it loaded with.
3. Apply the same change to the platform console's client.
4. `AuthContext` already reacts to `onTokenChange` (`apps/app/src/lib/auth.js:66-72`): a null token clears the session and the route gate sends the tab to `/auth`.

**Siblings**: server-side revocation of access tokens and a shorter lifetime are in Deferred with the reason. An expired refresh on its own is handled: the next 401 triggers `refresh()`, which fails and clears the token (`apiClient.js:39-51,73-76`).

**Must not break**: silent refresh in one tab updates the other tab's token through the same event (this is an improvement: it stops two tabs racing to spend the same single-use refresh cookie as often); sign-in still works.

**Verify**: add to `apiClient.test.js`: set a token with `setAccessToken('a')`, dispatch `new StorageEvent('storage', { key: 'ac_access_token', newValue: null })`, expect `getAccessToken()` to be null and a registered `onTokenChange` listener to have been called with null; an event for another key changes nothing. `npm run test:app`. Manual: two tabs signed in, sign out in one, the other lands on the sign-in page without a click. Mutation check: remove the listener, confirm the new test goes red, restore.

## Wave 3: Remaining MEDIUM UI findings

### TASK-3.1: Hide dashboard buttons that bounce the role straight back
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: none (decision Q13, recommended option a)
- **Finding**: UI-12
- **Files**: `apps/app/src/pages/Dashboard.jsx`

**Problem**: The dashboard's Export button is shown to everyone (`apps/app/src/pages/Dashboard.jsx:157`, `nav('/export')`) but `/export` needs `report:read` (`apps/app/src/routes.js:36`); an Officer is redirected back to the dashboard by the route guard (`apps/app/src/App.jsx:137`), so the button appears to do nothing. The "Nearing End of Life" card always links to `/depreciation` (`Dashboard.jsx:207`), which needs `depreciation:read` (`routes.js:34`) and bounces Supervisor, Officer and HSE officer the same way. The asset value card already guards its link (`Dashboard.jsx:190`).

**Fix**:
1. Import `ROUTES` and `canOpen` from `../routes` and `useCan`. Add `const opens = (path) => { const r = ROUTES.find((x) => x.path === path.split('?')[0]); return !r || canOpen(r, can) }`.
2. Render the Export button only when `opens('/export')`.
3. For every card and row in this file that has an `href` (`:190-210`, `:264`, `:276`, `:309`, `:332`, `:383`), pass `href: opens(href) ? href : null`; the card component already renders non-clickable when `href` is null (`go` at `:74`).

**Siblings**: `grep -rn "nav('/export')\|nav('/depreciation')\|nav('/analytics')\|to=\"/export\"" apps/app/src` and apply the same guard to any hit outside `Dashboard.jsx`; list them in the commit body. Sidebar entries are already filtered by `canOpen`.

**Must not break**: roles that can open the pages keep every link.

**Verify**: manual as the seeded officer: no Export button; "Nearing End of Life" is not clickable. As the seeded manager: both work. Screenshots per rule 16. `npm run e2e` (smoke opens the dashboard as every role).

### TASK-3.2: Save a work order's estimated cost as an estimate
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: UI-14
- **Files**: `apps/app/src/pages/work-orders/WorkOrderForm.jsx`, `apps/app/src/pages/work-orders/WorkOrderDetail.jsx`

**Problem**: The form field labelled "Estimated cost" (`apps/app/src/pages/work-orders/WorkOrderForm.jsx:159`) is read from and written to `cost_cents` (`:45`, `:69`), which the API defines as the actual cost, with `estimated_cost_cents` beside it (`apps/api/src/routes/workOrders/core.ts:23-27,45,72`). The detail panel then shows it as "Cost" (`WorkOrderDetail.jsx:141`). An estimate typed at creation is reported as money spent.

**Fix**:
1. `WorkOrderForm.jsx`: seed the field from `wo.estimated_cost_cents` (`:45`) and send `estimated_cost_cents` instead of `cost_cents` (`:69`). Do not send `cost_cents` from this form at all.
2. `WorkOrderDetail.jsx:141`: replace the single row with two: `['Estimated cost', wo.estimated_cost_cents ? money(wo.estimated_cost_cents) : '-']` and `['Actual cost', wo.cost_cents ? money(wo.cost_cents) : '-']`, using the same empty marker the neighbouring rows use.
3. Actual cost is entered in the close dialog (TASK-3.11); nothing else here.

**Siblings**: the spend approval reads `wo.estimated_cost_cents ?? wo.cost_cents` (`core.ts:185`), so it keeps working for old rows. Existing work orders that hold an estimate in `cost_cents` are left as they are (no data migration: it cannot be told apart from a real actual cost); note this in the changelog. Export column names: `grep -n "cost" apps/api/src/exports/datasets/workOrders.ts` and confirm both columns are exported; if only one is, log it in `OUT-OF-SCOPE.md`.

**Must not break**: creating and editing a work order; the "Send for spend approval" section.

**Verify**: manual: create a work order with estimated cost 45000; the detail shows Estimated cost 45,000 and Actual cost empty; `GET /api/work-orders/<id>` shows `estimated_cost_cents: 4500000` and `cost_cents: null`. Screenshots per rule 16. `npm run check`.

### TASK-3.3: Refuse moving a draft that is waiting on a named approver
- **Severity**: MEDIUM
- **Category**: workflow
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: UI-15
- **Files**: `apps/api/src/services/workOrders.ts`, `apps/api/src/routes/workOrders/core.ts`, `apps/app/src/lib/errors.js`, `apps/api/test/workOrderClose.test.ts` or a new `draftApproval.test.ts`

**Problem**: A work order raised "for approval" is a draft with a pending approval of kind `wo_approval`; accepting that approval moves it to New (`apps/api/src/approvalRouting.ts:196-216`). But `transitionWorkOrder` checks only the transition table (`apps/api/src/services/workOrders.ts:176-188`), so anyone with `wo:transition`, including the Officer who raised the draft, can move it to New or close it and skip the named approver.

**Fix**:
1. In `transitionWorkOrder`, after the `allowed` check and only when `cur[0].status === 'draft'`: `select 1 from public.approvals where entity_type = 'work_order' and entity_id = $1 and kind = 'wo_approval' and status = 'pending' limit 1`. When a row exists return `{ error: 'approval_pending' }`. Add that member to the `TransitionResult` union.
2. The approval's own acceptance path updates the row directly (`approvalRouting.ts:200`), not through `transitionWorkOrder`, so it is unaffected. Confirm by reading `approvalRouting.ts:190-232`.
3. `core.ts:325`: add `approval_pending: 409` to the `send` map.
4. `errors.js`: `approval_pending: 'This draft is waiting for approval. It moves on when the person it was sent to accepts it.'` (check the key is free first; `already_pending` is a different code).
5. A draft with no pending approval (auto-drafted by the health monitor, `created_by` null) stays movable as today.

**Siblings**: `DELETE /work-orders/:id` (archive, `core.ts:328`) on a draft with a pending approval: apply the same check and the same 409 there, since archiving also sidesteps the approver. `PATCH /work-orders/:id` cannot change status (`use_transition`). Grep to finish: `grep -rn "status = 'new'" apps/api/src` and list every writer.

**Must not break**: approving through Approvals still moves the draft to New; recalling, returning or discarding the approval leaves the draft movable again (status no longer `pending`); `apps/api/test/directApprovals.test.ts` and `approvals.test.ts` stay green.

**Verify**: test: as `opsManagerA` create a draft work order and send it for approval to `ownerA` (read `directApprovals.test.ts` for the request shape); as `opsManagerA` POST transition to `new`: 409 `approval_pending`; DELETE: 409; as `ownerA` approve: the work order is `new`. A draft with no approval transitions normally. Mutation check: remove the query, confirm the 409 assertion goes red, restore.

### TASK-3.4: Hide Approve and Dismiss on a draft waiting for approval
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: TASK-3.3
- **Finding**: UI-15
- **Files**: `apps/app/src/pages/work-orders/WorkOrderDetail.jsx`, `apps/app/src/pages/work-orders/WorkOrderBoard.jsx`, `apps/api/src/routes/workOrders/core.ts`

**Problem**: The detail panel offers "Approve" and "Dismiss" on every draft to anyone with `wo:transition` (`apps/app/src/pages/work-orders/WorkOrderDetail.jsx:157-171`), right under a banner that says the draft "moves to New when the person it was sent to accepts it" (`:118-120`). The board lets the same draft be dragged (`WorkOrderBoard.jsx:45`, `movable`). After TASK-3.3 these would answer 409.

**Fix**:
1. API: add `approval_pending` (boolean) to what `WO_SELECT` returns for list and detail: `exists (select 1 from public.approvals ap where ap.entity_type = 'work_order' and ap.entity_id = w.id and ap.kind = 'wo_approval' and ap.status = 'pending') as approval_pending`. `WO_SELECT` is defined near the top of `core.ts` (grep `WO_SELECT =`).
2. `WorkOrderDetail.jsx:157`: render the transition block only when `!(wo.status === 'draft' && wo.approval_pending)`.
3. Replace the banner condition at `:118` (`wo.created_by ? ... : ...`) with `wo.approval_pending ? <waiting text> : <the review-and-approve text>`, and reword the second so it fits a person-made draft too: "A draft. Review it and approve it into New below, or close it to dismiss."
4. `WorkOrderBoard.jsx:45`: `movable` is also false when `w.status === 'draft' && w.approval_pending`.

**Siblings**: `WorkOrdersPage.jsx` list actions: `grep -n "transition" apps/app/src/pages/work-orders/*.jsx` and apply the same condition to any other control that moves a draft.

**Must not break**: health-monitor drafts keep Approve and Dismiss; the "Approval to proceed" section (`:182-185`) stays.

**Verify**: manual: raise a work order for approval as the seeded officer; its detail shows the waiting banner and no Approve or Dismiss; on the board it cannot be dragged; the approver accepts it under Approvals and it appears in New. Screenshots per rule 16. `npm run e2e`.

### TASK-3.5: Require a location on every site
- **Severity**: MEDIUM
- **Category**: workflow
- **Effort**: S (<1h)
- **Depends on**: none (decision Q12)
- **Finding**: UI-18
- **Files**: `apps/app/src/pages/admin/SitesTab.jsx`, `apps/api/src/routes/sites.ts`, `apps/api/test/sitesLocation.test.ts` (new)

**Problem**: A site can be saved with Location "Unassigned" (`apps/app/src/pages/admin/SitesTab.jsx:26,58-59`; the API accepts `location_id: null`, `apps/api/src/routes/sites.ts:19`). The asset form requires a location and lists only that location's sites (`apps/app/src/pages/assets/AssetModal.jsx:65,111-112,222-223`), so a site with no location can never be chosen for an asset. NGML's "locations and sites" flow hits this the first time someone skips the select.

**Fix**:
1. `SitesTab.jsx`: change the first option to a disabled placeholder "Select location" and refuse to save without one: "Choose the location this site belongs to." When there are no locations at all, show "Add a location first (Locations tab)." in place of the select and disable Save.
2. `sites.ts`, `POST /sites` only: after the parse, when `location_id` is null or missing and the import-style "create location by name" path at `:135` did not produce one, answer `422 { error: 'location_required' }`. Read `:126-160` first: the handler already resolves `locId`; the check goes after that resolution, on `locId`.
3. `PATCH /sites/:id`: refuse `location_id: null` explicitly sent (`422 location_required`); a patch that does not mention `location_id` is untouched, so existing unassigned sites can still be renamed.
4. Sites list: for a site with no location show a small amber "No location" tag next to its name (`SitesTab.jsx:177` area) so existing ones are found and fixed.
5. `apps/app/src/lib/errors.js`: `location_required: 'Choose the location this site belongs to.'`.

**Siblings**: the Excel import can create sites (`apps/api/src/services/assetImport.ts`); read how it sets `location_id` for a created site (`grep -n "insert into public.sites" apps/api/src/services/assetImport.ts`) and confirm it always sets one; when it can create a site with none, log it in `OUT-OF-SCOPE.md`. Onboarding creates sites too: `grep -rn "createSite(" apps/app/src` and apply step 1's rule to each caller.

**Must not break**: editing an existing site that has a location; `apps/api/test/assetImport.test.ts`.

**Verify**: new test: as `ownerA` POST `/api/sites` with no `location_id`: 422 `location_required`; with a valid location: 201; PATCH an existing site `{ location_id: null }`: 422; PATCH `{ name }`: 200. Manual: the site form will not save without a location. Screenshots per rule 16.

### TASK-3.6: Refuse archiving a location that still has sites
- **Severity**: MEDIUM
- **Category**: workflow
- **Effort**: S (<1h)
- **Depends on**: none (decision Q12, recommended option a)
- **Finding**: UI-18
- **Files**: `apps/api/src/routes/locations.ts`, `apps/app/src/pages/admin/LocationsTab.jsx`, `apps/app/src/lib/errors.js`, `apps/api/test/sitesLocation.test.ts`

**Problem**: `DELETE /locations/:id` only stamps `deleted_at` (`apps/api/src/routes/locations.ts:85-93`). Its sites keep pointing at the archived location, which no longer appears in the asset form's location select, so those sites cannot be picked for an asset. The confirm text says the opposite of what happens: "Its sites keep working but lose their location link." (`apps/app/src/pages/admin/LocationsTab.jsx:20`).

**Fix**:
1. `locations.ts` DELETE: inside the transaction, first `select count(*)::int as n from public.sites where location_id = $1 and deleted_at is null`. When `n > 0` answer `409 { error: 'location_has_sites', sites: n }` and write nothing.
2. `LocationsTab.jsx:20`: confirm text "Archive this location? It will no longer appear in lists." On a `location_has_sites` error show "This location still has <n> site(s). Move or archive them first." (read `n` from the error; `apiClient.js` keeps only `missing` and `shortfalls` from the payload, so add `if (payload?.sites != null) err.sites = payload.sites` next to them at `apps/app/src/lib/apiClient.js:88-89`).
3. After a successful archive toast "Location archived." (this also covers that part of UI-28).
4. `errors.js`: `location_has_sites: 'This location still has sites. Move or archive them first.'`.

**Siblings**: archiving a site that still has assets: `grep -n "sitesRouter.delete" -A12 apps/api/src/routes/sites.ts`; when it archives without checking for live assets, log it in `OUT-OF-SCOPE.md` (not in this audit's findings). Member scopes that name the archived location (`memberships.location_scope`) keep the id; with no sites under it, it resolves to no sites, which is correct.

**Must not break**: archiving an empty location; the location filter.

**Verify**: test: create a location and a site in it; DELETE the location: 409 with `sites: 1`; archive the site; DELETE: 204. Mutation check: remove the count check, confirm the 409 assertion goes red, restore. Manual: the message names the count. Screenshots per rule 16.

### TASK-3.7: Export manufacturer, model, serial number and tags typed on the asset form
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: UI-19
- **Files**: `apps/app/src/pages/assets/AssetModal.jsx`, `db/migrations/<NEXT>_backfill_asset_identity_from_specs.sql` (new)

**Problem**: The asset form writes manufacturer, model, serial number and tags only into the `specs` JSON (`apps/app/src/pages/assets/AssetModal.jsx:30,34,76-80,87`). The export reads the real columns (`apps/api/src/exports/datasets/assets.ts:24,41`), and the API accepts them as top-level fields (`apps/api/src/routes/assets/core.ts:50-51,88-93`; `tags` is `string[]`). The Excel import writes both (`apps/api/src/services/assetImport.ts`). So anything typed by hand exports blank.

**Fix**:
1. `AssetModal.jsx`: in the payload built around `:88-106`, add top-level `manufacturer: form.manufacturer.trim() || null`, `model: form.model.trim() || null`, `serial_number: form.serial_number.trim() || null`, and `tags: <the same array the specs path builds at :87, or [] when empty>`. Keep writing `specs` as today (the detail view reads it).
2. Seed the form from the columns first and `specs` second: `manufacturer: asset?.manufacturer || s0.manufacturer || ''`, and likewise for model, serial number and tags (`:30,34`).
3. Migration `<NEXT>_backfill_asset_identity_from_specs.sql`: for assets already saved by the form, copy `specs->>'manufacturer'`, `'model'`, `'serial_number'` into the columns where the column is null and the spec key is a non-empty string; copy `specs->'tags'` into `tags` where `tags` is empty and the spec value is a JSON array of strings. First step: `\d public.assets` to confirm the four column names and the type of `tags` (expected `text[]`); when the type differs, stop and ask. Load: one `update` per column over `public.assets`, a few thousand rows at most on a client instance; safe to run in the normal migrate step.

**Siblings**: other form fields that have a real column but go to `specs`: `grep -n "setSpec(" apps/app/src/pages/assets/AssetModal.jsx` and compare each key with the `ALLOWED` list at `core.ts:45-52`; list every overlap in the commit body and apply step 1 to each overlap found.

**Must not break**: editing an asset imported from Excel keeps its column values; the asset detail panel.

**Verify**: manual: create an asset by hand with manufacturer, model, serial, two tags; Export, Assets (xlsx): the four columns are filled. API check: `GET /api/assets/<id>` shows the top-level fields. After the migration on the dev database, an asset created before this task also exports them. `npm run check`; `apps/api/test/exports.test.ts` and `assets.test.ts` green.

### TASK-3.8: Confirm destructive actions and report failures on defects, risks and approvals
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: UI-20
- **Files**: `apps/app/src/pages/Defects.jsx`, `apps/app/src/pages/Risks.jsx`, `apps/app/src/pages/Approvals.jsx`, `apps/app/src/pages/work-orders/WorkOrderDetail.jsx`

**Problem**: Several actions have no error handling and no confirmation, so a refusal is an unhandled promise rejection (nothing visible) and a mis-click is final:
- `Defects.jsx:336-340` `setStatus` and `:342-346` `archive`: no try/catch; archive has no confirm.
- `Risks.jsx:370` `archive`: no try/catch, no confirm.
- `Approvals.jsx:315` `retire`: no try/catch, no confirm; `:311` `load` has `try { ... } finally` with no catch, so a failed load shows an empty matrix.
- `WorkOrderDetail.jsx:30`: `.catch(() => setLoading(false))` then `if (!wo) return null` (`:90`): a work order that fails to load from a deep link renders nothing.

**Fix**:
1. Use the hooks the pages already use elsewhere: `useToast` and `useConfirm` (`ask`), and `errorText` from `lib/errors` (see `apps/app/src/pages/admin/SitesTab.jsx:130-133` for the exact pattern).
2. `Defects.jsx`: wrap `setStatus` in try/catch with `toast.error(errorText(e))`; `archive`: `ask('Archive this defect? It leaves the register.', { danger: true, confirmLabel: 'Archive' })` first, then try/catch, then `toast.success('Defect archived.')`.
3. `Risks.jsx`: same for `archive` with "Archive this risk assessment?" and "Risk archived."
4. `Approvals.jsx`: `retire`: `ask('Retire this rule? New requests will no longer match it. Requests already raised are unaffected.', { danger: true, confirmLabel: 'Retire' })`, try/catch, toast; `load` (`:311`): add `catch (e) { setError(errorText(e, 'Could not load the approval rules.')) }` and render that error with a Retry button in place of the empty table (the page's other tabs show how errors are rendered; match them).
5. `WorkOrderDetail.jsx`: keep an `error` state set in the catch at `:30`; when set, render inside the same `detail-panel` wrapper: "This work order could not be opened. It may have been archived, or it is outside your sites." with a Close button calling the existing close handler prop.

**Siblings**: find the same shape elsewhere: `grep -rn "const [a-zA-Z]* = async ([a-z, ]*) => { await " apps/app/src/pages apps/app/src/components` (one-line async handlers with no try). Fix each hit the same way and list them in the commit body. Leave the silent catches the audit cleared as deliberate (optional lookups, `Defects.jsx:328`).

**Must not break**: successful paths behave as before plus a confirmation step; no double toasts.

**Verify**: manual with the dev API stopped mid-session (or DevTools offline): each of the five actions now shows an error toast or error state. With it running: each destructive action asks first. Deep link `/work-orders?id=00000000-0000-0000-0000-000000000000` shows the message. Screenshots per rule 16. `cd apps/app && npm run lint`.

### TASK-3.9: Allow Deferred on a defect only after an approved deferral
- **Severity**: MEDIUM
- **Category**: workflow
- **Effort**: M (1-3h)
- **Depends on**: none
- **Finding**: UI-21
- **Files**: `apps/api/src/routes/defects.ts`, `apps/app/src/pages/Defects.jsx`, `apps/app/src/lib/errors.js`, `apps/api/test/defectDeferral.test.ts` (new)

**Problem**: The defect detail offers every other status as a one-click button, "Deferred" included (`apps/app/src/pages/Defects.jsx:536-537`, `DEFECT_STATUSES.filter(...)`), directly above the "Deferral" section that says "Accepting a defect instead of fixing it goes through the approval matrix" (`:276`) and submits an approval of kind `defect_deferral` (`:231`). `PATCH /defects/:id` accepts any status (`apps/api/src/routes/defects.ts:140-145`). Nothing in the API sets a defect to deferred when such an approval is approved (`grep -rn "deferred" apps/api/src` finds only read queries), so the button is the only way to defer, and it works with no approval at all.

**Fix**:
1. First step: confirm the literal for an approved approval: `grep -n "APPROVAL_STATUSES" -A4 packages/domain/index.js` (expected to include `'approved'`). Use that literal below.
2. `defects.ts` PATCH: when `patch.status === 'deferred'`, inside the transaction and before the update, `select 1 from public.approvals where entity_type = 'defect' and entity_id = $1 and kind = 'defect_deferral' and status = 'approved' limit 1`. When no row, answer `409 { error: 'deferral_not_approved' }`.
3. `Defects.jsx`: the detail already loads the defect's approvals in the Deferral section (`listApprovals({ entity_type: 'defect', entity_id })`, `:220`). Lift "has an approved deferral" up to the detail (a small state set by that section through a callback prop) and filter `'deferred'` out of the quick buttons at `:536` unless it is true.
4. `errors.js`: `deferral_not_approved: 'A defect can be deferred only after its deferral request is approved.'`.

**Siblings**: `POST /defects` accepts `status` in its input (`defectInput`, `defects.ts:128`): apply the same refusal there (a new defect cannot be born deferred). The escalation and dashboard queries only read the status. Grep to finish: `grep -rn "status" apps/api/src/services/defects.ts` for any other writer and list it.

**Must not break**: every other status change; resolving and reopening stamps (`defects.ts:147-152`).

**Verify**: new test: as `ownerA` create a defect; PATCH `{status:'deferred'}`: 409 `deferral_not_approved`; insert an approved `defect_deferral` approval for it through `withClient` (columns as used by `apps/api/src/routes/approvals/matrix.ts:84-90`); PATCH again: 200. POST a defect with `status:'deferred'`: 409. Mutation check: remove the query, confirm red, restore. Manual: the Deferred button is absent until a deferral is approved. Screenshots per rule 16.

### TASK-3.10: Open the record from the calendar and from a defect's work order
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: none
- **Finding**: UI-22
- **Files**: `apps/app/src/pages/Calendar.jsx`, `apps/app/src/pages/Defects.jsx`

**Problem**: Calendar chips and day rows navigate to the bare list (`apps/app/src/pages/Calendar.jsx:17-19` `route` values, used at `:215` and `:238`) although each event carries its id and all three targets read `?id=` (`WorkOrdersPage.jsx:45`, `Inspections.jsx:12`, `Maintenance.jsx:47` with `tab=pm`). The work order reference on a defect row goes to `/work-orders` (`apps/app/src/pages/Defects.jsx:450`) although `d.work_order` is on the row.

**Fix**:
1. `Calendar.jsx`: turn `route` into a function per entity: `work_order: (id) => \`/work-orders?id=${id}\``, `pm_task: (id) => \`/maintenance?tab=pm&id=${id}\``, `inspection: (id) => \`/inspections?id=${id}\``; call it with the event's id at both call sites.
2. First confirm the event object's id field: read the calendar API's row shape (`apps/api/src/routes/analytics.ts:236` onward) and use that field; the React key at `Calendar.jsx:215` already uses `e.id`.
3. `Defects.jsx:450`: `nav(\`/work-orders?id=${d.work_order.id}\`)`. Confirm the list row includes `work_order.id` (read `SELECT` in `apps/api/src/routes/defects.ts`); when it carries only `ref`, add `'id', w.id` to that `jsonb_build_object` and include `apps/api/src/routes/defects.ts` in the commit.
4. Reuse `notificationHref` from `lib/notificationLink.js` instead of new literals where the entity names match (`work_order`, `pm_task`, `inspection`): `notificationHref({ entity_type: e.entity, entity_id: e.id })`. This keeps one table of record links.

**Siblings**: other "open the list" links to a known record: `grep -rn "nav('/work-orders')\|nav('/inspections')\|nav('/maintenance')" apps/app/src` and fix each one that has an id in scope; list the rest (true list links such as the dashboard's "View all") in the commit body. The low-severity dashboard link items are in TASK-4.3.

**Must not break**: a PM task outside the 30-day window or already completed is not in the list the Maintenance page loads; the page then opens with nothing highlighted, as today. Do not widen that filter here.

**Verify**: manual: click a work order, a PM task and an inspection on the calendar; each opens its record. Click a defect's work order reference; the work order opens. Screenshots per rule 16. `npm run check`.

### TASK-3.11: Ask for a completion report when a work order is closed
- **Severity**: MEDIUM
- **Category**: feature
- **Effort**: M (1-3h)
- **Depends on**: TASK-3.2 (decision Q11, recommended option a)
- **Finding**: UI-23
- **Files**: `apps/app/src/pages/work-orders/CloseWorkOrderModal.jsx` (new), `apps/app/src/pages/work-orders/WorkOrderDetail.jsx`, `apps/app/src/pages/work-orders/WorkOrderBoard.jsx`, `apps/app/src/lib/db/workOrders.js`

**Problem**: Closing a work order is one click (`apps/app/src/pages/work-orders/WorkOrderDetail.jsx:163-167`, and a drag on the board). The API accepts a completion report on the transition (`report` in `transitionInput`, `apps/api/src/routes/workOrders/core.ts:309-314`), limited to `completion_notes, root_cause, failure_mode, corrective_actions, safety_observations, downtime_hours, actual_hours, cost_cents` (`REPORT_FIELDS`, `apps/api/src/services/workOrders.ts:34-37`), but the client never sends it (`transitionWorkOrder(id, newStatus, comment)`, `apps/app/src/lib/db/workOrders.js:35-37`). Analytics MTTR, downtime and cost read these fields and stay empty.

**Fix**:
1. `workOrders.js`: `transitionWorkOrder(id, newStatus, comment = '', report)` sends `{ status, comment, ...(report ? { report } : {}) }`.
2. New `CloseWorkOrderModal.jsx` on the shared `Modal`: fields, all optional: "What was done" (`completion_notes`, textarea), "Root cause" (`root_cause`), "Failure mode" (`failure_mode`), "Hours worked" (`actual_hours`, number), "Downtime (hours)" (`downtime_hours`, number), "Actual cost" (`cost_cents`, entered in the organisation's currency and multiplied by 100, with the currency symbol the edit form uses). Buttons "Close work order" and "Cancel". Send only the fields that were filled, numbers as numbers.
3. First step: confirm each field's type in the zod schema or column (`grep -n "actual_hours\|downtime_hours\|root_cause\|failure_mode\|completion_notes" apps/api/src/routes/workOrders/core.ts`) and match it (number vs string).
4. `WorkOrderDetail.jsx`: when the chosen next status is `closed`, open the modal instead of calling `transition('closed')` directly; on submit call `transitionWorkOrder(wo.id, 'closed', '', report)` through the existing `transition` path so its error handling (`insufficient_stock` with shortfalls) still shows.
5. `WorkOrderBoard.jsx`: a drop on the Closed column opens the same modal for that work order (the board calls a handler from `WorkOrdersPage.jsx`; route it through one shared `requestClose(wo)` there).
6. Show the saved report on the detail panel of a closed work order: a "Completion report" block listing the fields that have values.

**Siblings**: Does NOT include: making any field mandatory, parts consumption changes, or a report on PM tasks (they have their own notes field). `safety_observations` and `corrective_actions` are accepted by the API and left off the form on purpose to keep it short; listed in Deferred.

**Must not break**: closing with every field empty works exactly as today's one-click close; the stock shortfall refusal; `apps/api/test/workOrderClose.test.ts`.

**Verify**: manual: close a work order with hours 3, downtime 1.5, root cause "seal wear"; the detail shows the report; `GET /api/work-orders/<id>` returns those values; Analytics downtime for that asset is no longer zero. Close another with nothing filled: it closes. Screenshots per rule 16. `npm run check`, `npm run e2e`.

## Wave 4: Honesty items and the LOW batch

### TASK-4.1: Make the screens that lean on Warehouse Inventory honest
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: none (decision Q9, recommended option a)
- **Finding**: UI-08
- **Files**: `apps/app/src/pages/work-orders/detailSections.jsx`, `apps/app/src/components/Sidebar.jsx`, `packages/ui/index.css`

**Problem**: `/spare-parts` renders `ComingSoon` (`apps/app/src/App.jsx:76-77`) and its sidebar entry is inert (`apps/app/src/routes.js:31`, `soon: true`; `apps/app/src/components/Sidebar.jsx:45-48`). Screens that depend on it still pretend: the work order "Add a part" picker lists catalogue parts and is an empty select on a clean instance (`apps/app/src/pages/work-orders/detailSections.jsx:210,266`), with no way for a tester to add a part; with the sidebar collapsed the "Soon" tag is hidden by CSS (`packages/ui/index.css`, grep `.nav-soon`), leaving an icon that does nothing and says nothing.

**Fix**:
1. `detailSections.jsx`, `PartsSection`: when the catalogue is empty and the work order has no parts, render the section heading with one line, "Parts are managed in Warehouse Inventory, which is not open yet.", and no select. When the work order already has parts, list them as today.
2. `Sidebar.jsx:46`: the inert entry's `title` currently joins the label and "coming soon" with an em dash. Change it to `${item.label}: coming soon` and add `aria-label` with the same text.
3. `index.css`: in the collapsed-sidebar rule that hides `.nav-soon`, keep it hidden but give `.nav-item.disabled` reduced opacity (0.45) in the collapsed state so the icon reads as unavailable.
4. Do not route `pages/SpareParts.jsx`.

**Siblings**: low-stock notifications (`low_stock`, `db/migrations/0022_parts_and_depreciation.sql:473-510`) have nowhere to link; with an empty catalogue none are produced. TASK-1.9 gives the kind a label and a switch and deliberately no link. `grep -rn "spare-parts\|SpareParts" apps/app/src` and list any other entry point; the dashboard has none.

**Must not break**: a work order that already carries parts (seeded data) still shows and edits them.

**Verify**: manual on a database with no parts: the work order detail shows the one-line note. On the seeded dev database (which has parts): the picker works as before. Collapse the sidebar: the Warehouse icon is dimmed and its tooltip reads "Warehouse Inventory: coming soon". Screenshots per rule 16.

### TASK-4.2: Reword Integrations as saved configuration, not live connections
- **Severity**: MEDIUM
- **Category**: frontend
- **Effort**: S (<1h)
- **Depends on**: none (decision Q10, recommended option a)
- **Finding**: UI-13
- **Files**: `apps/app/src/pages/Integrations.jsx`

**Problem**: The Integrations page, open to every role (`apps/app/src/routes.js:40`), promises things that do not exist. The Termii toggle says "SMS notifications will be sent" (`apps/app/src/pages/Integrations.jsx:168`) but nothing sends SMS (`apps/api/src/routes/integrations.ts` only stores configuration). Each card and the page header say a secret "is stored in this database and never displayed after entry" (`:31`, `:53`, `:232`) but no field exists to enter one. "Sync asset master" and "Send test SMS" are permanently disabled buttons (`:191`). A "Connector wiring" box at the bottom is a note to developers (`:253-256`).

**Fix**:
1. Page subtitle (`:232`): "Connection settings for your ERP and SMS provider. These are saved for commissioning; no data is sent or received yet."
2. Remove both `secretNote` values (`:31`, `:53`) and where they render.
3. Toggle caption (`:168`): replace with "Saved. Sending starts once the connector is commissioned for this instance." shown in both states.
4. Remove the disabled sync and test buttons (`:191` block) and the `syncLabel` fields.
5. Replace the "Connector wiring" box (`:251-256`) with one plain line under the cards: "To switch a connector on, contact AssetCore support."
6. Card descriptions (`:20`, `:44`): prefix each with "When commissioned: ".

**Siblings**: the Notifications preferences page makes no SMS claim (`grep -n -i "sms" apps/app/src/pages/Notifications.jsx`). `grep -rn -i "sms\|sap" apps/app/src --include=*.jsx -l` and list any other page that claims a live connector.

**Must not break**: saving configuration as the owner still works (`PUT /integrations/:kind`, `integration:manage`); other roles still see the page read-only.

**Verify**: read the page as the seeded owner and as the seeded viewer: no sentence claims that anything is sent, synced or stored as a secret. Save a Termii sender id as owner: saved. Screenshots per rule 16. `cd apps/app && npm run lint` (removed fields must leave no unused variables).

### TASK-4.3: Fix the low-severity copy and feedback items in one pass
- **Severity**: LOW
- **Category**: cleanup
- **Effort**: M (1-3h)
- **Depends on**: TASK-2.4 (invite wording), TASK-3.6 (location toast)
- **Finding**: UI-24, UI-25, UI-26, UI-27, UI-28, UI-30 and the small items in 06 Part 3
- **Files**: `apps/app/src/pages/Devices.jsx`, `apps/app/src/pages/Settings.jsx`, `apps/app/src/pages/Onboarding.jsx`, `apps/app/src/pages/Approvals.jsx`, `apps/app/src/pages/assets/AssetsPage.jsx`, `apps/app/src/pages/Notifications.jsx`, `apps/app/src/pages/admin/UsersTab.jsx`, `apps/app/src/pages/admin/SitesTab.jsx`, `apps/app/src/pages/admin/CategoriesTab.jsx`, `apps/app/src/pages/Maintenance.jsx`, `apps/app/src/pages/Dashboard.jsx`

**Problem**: Small wording and feedback faults a tester will notice and report, none of which changes behaviour. Each is listed with its place in Fix.

**Fix** (one commit; each line is a complete instruction):
1. UI-24, `Devices.jsx:305`: the empty-state step names internals ("ingest-telemetry Edge Function", "telemetry_readings") and no ingest endpoint exists. Replace the step's text with title "Readings" and description "Live readings appear here once a telemetry connector is commissioned for this instance."
2. UI-25, "Org Owner": replace with "System Admin" in user-facing strings at `Settings.jsx:253,326,369` and `Onboarding.jsx:77`. Leave code comments.
3. UI-25, `Approvals.jsx:258`: "In naira, floor included..." becomes "In your organisation's currency, floor included and ceiling excluded, so bands sit end to end without overlapping." Do not rename the `min_naira` and `max_naira` state keys.
4. UI-25, `AssetsPage.jsx:154`: page title "Asset Registry" becomes "Assets" to match the sidebar and breadcrumb.
5. UI-25, `Notifications.jsx:254`: the raw entity type ("pm task event"). Replace with a label map: `work_order` "Work order", `pm_task` "Maintenance task", `inspection` "Inspection", `asset` "Asset", `compliance_licence` "Licence", `approval` "Approval request", `defect` "Defect"; unknown types show "Notification".
6. UI-26, `UsersTab.jsx:20`: `ROLES_LIST` offers "System Admin" to every inviter, and the API refuses a non-owner granting owner (`apps/api/src/routes/orgMembers.ts:102`). Filter `owner` out of the role options unless the signed-in user's role is `owner` (the page already imports the role helpers at `:8`; read the caller's role from `useAuth`).
7. UI-27, `Settings.jsx:84`: remove the line "Profile photo coming soon".
8. UI-28: after a successful archive or delete add a success toast: `SitesTab.jsx:132` "Site archived."; `CategoriesTab.jsx:21` "Category deleted." And change the category confirm at `CategoriesTab.jsx:20` to "Delete this category? Assets that use it will be left with no category. This cannot be undone." (the API clears it from every asset, `apps/api/src/routes/categories.ts:61-69`).
9. UI-30, `Notifications.jsx:113`: `getPreferences()` has no failure handling, so a failed load shows default switches as if saved. Add a catch that sets an error state and renders "Could not load your preferences." with a Retry button in place of the switches.
10. Small item, `Maintenance.jsx:206`: "Clear filter" is `<a href="/maintenance">` (a full page reload). Replace with a `Link` from `react-router-dom` to `/maintenance`, same text and style.
11. Small item, `Dashboard.jsx:201`: the "Overdue WOs" card links to `/work-orders?status=open`. First read which query parameters `WorkOrdersPage.jsx` understands (`grep -n "searchParams.get" apps/app/src/pages/work-orders/WorkOrdersPage.jsx`); when it has an overdue filter parameter, link to it; when it has none, leave the link and add the item to `OUT-OF-SCOPE.md`.
12. Small item, `Dashboard.jsx:276-279`: the "PM Compliance (12mo)" row links to compliance audits. Link it to `/maintenance` instead.

**Siblings**: after the edits run `grep -rn "Org Owner\|coming soon\|Edge Function\|naira" apps/app/src --include=*.jsx` and confirm the only hits left are code comments, the `ComingSoon` page for Warehouse Inventory, and state key names; list them in the commit body.

**Must not break**: nothing beyond the existing test suite; no behaviour change other than the role option filter in step 6 and the two link targets in steps 10 and 12.

**Verify**: `npm run check` and `npm run e2e`. Manual: as the seeded admin, the invite role list has no "System Admin"; as the seeded owner it does. Open each edited page once and read the changed sentence. Screenshots per rule 16 for steps 1, 4, 6 and 9.

## Already correct (do not "fix")

- `POST /auth/forgot-password` always answers 200 whatever the address (`apps/api/src/auth/routes.ts:151`). TASK-1.10 keeps that; do not make it reveal whether an account exists.
- Login gives one error for an unknown user and a wrong password (`auth/routes.ts:70-72`). TASK-2.3 keeps that.
- `skipSuccessfulRequests: true` on `loginLimiter` (`auth/routes.ts:44`) is deliberate (S-03 fix). Do not remove it.
- `app.set('trust proxy', 1)` (`apps/api/src/app.ts:22`) matches the shipped single nginx hop. Do not raise it.
- Only `/api/assets/import` gets the 5 MB JSON limit (`app.ts:32-34`). Do not raise the global limit.
- `requireAuth` does not hit the database on every request and `requireActiveMembership` skips GETs (`apps/api/src/middleware/requireAuth.ts:4-7`, `requireActiveMembership.ts:7-21`): a documented trade-off. Do not add per-request user lookups.
- `PATCH /org` has no `requireCap` on purpose: the `org_update` policy is owner-only (`db/migrations/0001_baseline.sql:889-891`) and the UI now matches (82ac380).
- `asset_activity` and `audit_log` are organisation-scoped and the routes check asset visibility first (`apps/api/src/routes/assets/core.ts:160-175,243-247`).
- Refresh tokens: hashed, single-use, rotated, httpOnly, SameSite=Lax, path `/api/auth` (`auth/routes.ts:16-23`).
- CSV and XLSX exports neutralise formula cells and are audited.
- The Email column in notification preferences is real since 7f090fc; do not hide it.
- Manager cannot schedule inspections (no `inspection:create` in `MANAGER_CAPS`, `packages/rbac/index.js:61-74`): intended by the role matrix as it stands; see Deferred (U-03).

## Deferred / not planned

- **NEW-02, server side**: access tokens are not revocable and live up to 60 minutes after sign-out, password reset or disable (reads only, for a disabled member). Documented trade-off (`requireAuth.ts:4-7`); fixing it means a per-request session check or a token version, which is a design change, not a UAT fix. The owner can shorten the window by setting `JWT_ACCESS_TTL=15m` on the host. TASK-2.12 fixes the part a tester can see.
- **S-05, remaining tables**: approvals (person-routed; a requester and approver must see theirs whatever the site), spare parts, stock movements, work-order parts and tasks (reached only through a work order the caller can already see), telemetry readings (no ingest path exists), audit log (needs `audit:read`). Left organisation-scoped under decision Q4.
- **S-13, CI `npm audit` step**: `deploy.yml` waits on the check workflow; a new advisory in any dependency would block a deploy mid-UAT. Revisit after UAT as a non-blocking scheduled job.
- **S-11, `server_name myassetcore.com` hardcoded in nginx** (`deploy/nginx/nginx.conf:5,18,20-21`): the production host is that name; a second host needs the file templated. Not needed for NGML's UAT.
- **U-03**: Manager cannot schedule inspections while Supervisor and Officer can. A role-matrix choice for the owner after UAT feedback; can be granted per user today (`GRANTABLE_CAPS`).
- **U-04**: an Officer can fetch exports by URL for data they can already read on screen. Harmless.
- **UI-29**: fields the API accepts that no form offers (asset criticality, lifecycle status, supplier, warranty, notes; site latitude and longitude; defect assignee; editing or cancelling an inspection). New form work, not defects; candidates for the next round.
- **UI-30, remaining parts**: generic "Some of what was entered is not valid" on validation refusals needs per-field messages from the API (a wider change); assignee pickers hiding a failed user load. Low value for UAT.
- **Small items not in TASK-4.3**: work order status and assignee are independent ("Move to Assigned" with nobody assigned) and a retried "raise as defect" can duplicate defects: both are behaviour changes needing design, logged for the next round.
- **UI-23**: `safety_observations` and `corrective_actions` are left off the close dialog to keep it short.
- **LOW security notes** in 03 (password policy is length only; older reset tokens stay valid until expiry; replayed refresh token does not revoke siblings; `/api/health` returns the raw database error; API container runs as root; `PATCH /org/settings` lets `org:manage` change depreciation policy; seat count not checked on invite; `/org/users` lists all members to every member; dashboard sums purchase value for every role): seen, not planned for this round.
- **`deploy/deploy.sh`** is not in the repo and could not be audited (03 section A). Owner to confirm it never runs `scripts/seed-dev.mjs`; TASK-2.1 makes that harmless under `NODE_ENV=production`.

## After execution

When the four waves are done and deployed with the owner's go-ahead, run a user acceptance round over the five NGML flows with one account per role before NGML's own testers start: `em-uat-plan` builds a checklist the owner works through, `em-uat-plan-execute` builds it and drives the browser. `e2e/ngml-journey.spec.js` (TASK-1.1) is the rerunnable core of that round. Audits read code; UAT walks it, and every past round on this app found real defects. When a UAT round finds a defect, the fix session sweeps the whole app for the same class of defect, not only the screen where it was reported, and adds the finding to this folder.
