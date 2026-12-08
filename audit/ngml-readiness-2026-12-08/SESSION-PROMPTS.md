# Session prompts: AssetCore NGML readiness plan

One prompt per wave. Paste one into a fresh session, in order. Run one session at a time. Each prompt is complete on its own.

Before Wave 1: the owner answers the Decisions in `IMPLEMENTATION-PLAN.md` (or says "go with your recommendations") and the answers are written into that section with the date. Tasks marked with a Q-number in the Status table do not run until their decision is recorded.

Shared facts for every wave (repeated inside each prompt so it stands alone):

- Repo: `/Users/malikkabir/Documents/Claude/Claude Code/AssetCore`. Topic branch: `uat/ngml-readiness`. Plan baseline: `4f8a19f`.
- Pushing `main` deploys to production. No session pushes or merges `main`.
- `deploy/docker-compose.dev.yml` has an unrelated local change. Never stage it.

---

## Wave 1: What NGML testers meet first

You are implementing an approved plan for AssetCore, an asset management app (Express + TypeScript + Postgres API, React app). Do not re-audit or redesign; follow the plan.

Read these first, fully, before touching code:
1. `audit/ngml-readiness-2026-12-08/IMPLEMENTATION-PLAN.md` (section 0 is binding for every task; then "Repo orientation", "Verification setup", "Decisions", and Wave 1)
2. `audit/ngml-readiness-2026-12-08/03-security.md` and `06-frontend-ui.md` (the reasons)
3. `audit/ngml-readiness-2026-12-08/OUT-OF-SCOPE.md` if it exists (not in scope; do not fix these, only add new ones)
4. `CHANGELOG.md`, the "Unreleased" entries (the writing style to match)

State: commits 7561275, 7f090fc, 82ac380, 5a35d86 and 4f8a19f are on `uat/ngml-readiness` and fixed UI-01 to UI-07, UI-09, UI-11, S-03, S-14, S-15 and mitigated S-01. Nothing from this plan has been executed yet.

Do: TASK-1.1, TASK-1.2, TASK-1.3, TASK-1.4, TASK-1.5, TASK-1.6, TASK-1.7, TASK-1.8, TASK-1.9, TASK-1.10, TASK-1.11, in that order. Stop after TASK-1.11.

Setup:
- `cd "/Users/malikkabir/Documents/Claude/Claude Code/AssetCore"`, then `git branch --show-current` (expect `uat/ngml-readiness`) and `git status --short` (expect only ` M deploy/docker-compose.dev.yml` and this audit folder). If the branch differs or other files are modified, another session may be using the folder: stop and ask.
- Work directly on `uat/ngml-readiness`. Do not create a branch, do not push.
- Checks need a local Postgres with a database `assetcore_test`: `export TEST_DATABASE_URL=postgres://assetcore_app:assetcore_app@localhost:5432/assetcore_test` and `export TEST_DATABASE_URL_OWNER=<a local superuser URL on assetcore_test>`. If you cannot reach a database, say so at once and follow the fallback in "Verification setup".
- Preview: `npm run dev:api` and `npm run dev:app` against a dev database seeded with `npm run seed:dev` (one account per role, `<role>@ngml.example`; the password is in the header of `scripts/seed-dev.mjs`; do not print it). Browser tests: `npm run e2e`.
- Known traps: lint runs inside `apps/app` with a limit of 2 warnings; `knip` (deadcode) fails on an exported function nobody imports, so add the caller in the same commit as a new export; the e2e job runs every spec, so a test known to fail must be `test.fixme` until its fix lands.

Evidence: for each UI task, a before and an after screenshot at 1280px and 390px wide, saved to `audit/ngml-readiness-2026-12-08/evidence/wave-1/TASK-<id>-<before|after>-<width>.png`. Sign in with the seeded accounts on the local dev app only. For API tasks, keep the name of the new test and its pass line for the report.

How to work:
- One commit per task. The title says what changes for a user in a plain sentence (see `git log --oneline -5` for the style); the last line of the body is the task ID, for example `TASK-1.2`. No em dashes anywhere. Never stage `deploy/docker-compose.dev.yml`; check with `git show --stat HEAD` after each commit.
- After every task: run the task's Verify, then `npm run check` from the repo root. Read the result before committing. Update the Status table in the plan in the same commit.
- Security tasks (1.2, 1.3, 1.11): do the mutation check the task describes and say in the commit body that you did.
- Decisions already taken: read the Decisions section; a decision with a recorded answer is settled. TASK-1.2, 1.3 and 1.4 need Q1. If Q1 has no recorded answer, skip those three, mark them "blocked: Q1" in your report, and continue with TASK-1.5. Anything else that needs a decision: stop and ask.
- A task that conflicts with the code: stop and ask. A needed change outside the scope fence: log it in `OUT-OF-SCOPE.md` and skip it.
- If the session is running long, stop at a commit boundary, report, and say which task is next. The owner starts a new session with this same prompt; the Status table shows what remains.

Finish: add one "Unreleased" entry to `CHANGELOG.md` covering this wave in the existing style. Show the evidence paths, the list of commits with their task IDs, every deviation from the plan, and anything added to `OUT-OF-SCOPE.md`. Then stop and wait. Do not push. When the owner approves, the next wave is Wave 2.

---

## Wave 2: Remaining security

You are implementing an approved plan for AssetCore, an asset management app (Express + TypeScript + Postgres API with row-level security, React app). Do not re-audit or redesign; follow the plan.

Read these first, fully, before touching code:
1. `audit/ngml-readiness-2026-12-08/IMPLEMENTATION-PLAN.md` (section 0 is binding for every task; then "Repo orientation", "Verification setup", "Decisions", and Wave 2)
2. `audit/ngml-readiness-2026-12-08/03-security.md` (the reasons)
3. `audit/ngml-readiness-2026-12-08/OUT-OF-SCOPE.md` if it exists (do not fix these, only add new ones)
4. `docs/SECURITY.md` and `docs/DEPLOYMENT.md` (two tasks add to them)

State: Wave 1 (TASK-1.1 to 1.11) is committed on `uat/ngml-readiness`; check the Status table for each task's SHA. `apps/api/src/assignee.ts` and `apps/api/src/middleware/requirePasswordChanged.ts` exist from Wave 1.

Do: TASK-2.1, TASK-2.2, TASK-2.3, TASK-2.4, TASK-2.5, TASK-2.6, TASK-2.7, TASK-2.8, TASK-2.9, TASK-2.10, TASK-2.11, TASK-2.12, in that order. Stop after TASK-2.12.

Setup:
- `cd "/Users/malikkabir/Documents/Claude/Claude Code/AssetCore"`, then `git branch --show-current` (expect `uat/ngml-readiness`) and `git status --short` (expect only ` M deploy/docker-compose.dev.yml`). Anything else: stop and ask.
- Work directly on `uat/ngml-readiness`. Do not create a branch, do not push.
- `export TEST_DATABASE_URL=postgres://assetcore_app:assetcore_app@localhost:5432/assetcore_test` and `export TEST_DATABASE_URL_OWNER=<a local superuser URL on assetcore_test>`. Every task in this wave except 2.2 and 2.7 needs the API tests; without a database, stop and say so.
- Migrations (TASK-2.3, 2.5, 2.6): `ls db/migrations | tail -3` and take the next free number at the moment you write the file. Never edit files 0001 to 0033. The API test suite migrates `assetcore_test` itself; to re-test a changed migration drop and recreate that database first. Apply to your dev database with `npm run migrate`.
- TASK-2.7 and 2.8 touch nginx: check whether Docker is available (`docker version`). TASK-2.7 has a fixed rule for what to ship when it is not; follow it, do not improvise.
- Known traps: tests share one app instance and the login limiter is raised under `NODE_ENV=test`, but the new per-address lockout (TASK-2.3) is not: use an address created inside that test, never a shared fixture user, for wrong-password attempts. Row-level-security policies are checked as the role `assetcore_app`; a test that passes through the owner client proves nothing.

Evidence: for each task, the new test's name and pass line; for the mutation check, one line saying which guard was removed and which assertion went red. TASK-2.7: the `curl -I` header output and a note of which pages were opened under the policy. TASK-2.2: the output of the final grep. Save any screenshots to `audit/ngml-readiness-2026-12-08/evidence/wave-2/`.

How to work:
- One commit per task. The title says what changes for a user or operator in a plain sentence; the last line of the body is the task ID. No em dashes. Never stage `deploy/docker-compose.dev.yml`.
- After every task: run the task's Verify including its mutation check, then `npm run check` from the repo root. Read the result before committing. Update the Status table in the same commit.
- Decisions: TASK-2.2 needs Q8, 2.3 needs Q2, 2.4 needs Q3, 2.5 and 2.6 need Q4, 2.7 needs Q6, 2.8 needs Q7, 2.11 needs Q5. A task whose decision has no recorded answer is skipped and reported as "blocked: Q<n>". Do not pick an option yourself.
- Never print, log or commit a real password, token or secret. Do not repeat the evaluation password that TASK-2.2 removes, not even in the commit message.
- A task that conflicts with the code: stop and ask. A needed change outside the scope fence: log it in `OUT-OF-SCOPE.md` and skip it.
- If the session is running long, stop at a commit boundary, report, and say which task is next.

Finish: add one "Unreleased" entry to `CHANGELOG.md` for this wave (name the new migrations by number, and say that TASK-2.3 can lock an address for 15 minutes). List the owner actions that this wave makes due (owner actions 2, 3, 4 and 7 in the plan). Show the evidence, the commits with task IDs, deviations, and anything added to `OUT-OF-SCOPE.md`. Then stop and wait. Do not push. When the owner approves, the next wave is Wave 3.

---

## Wave 3: Remaining MEDIUM UI findings

You are implementing an approved plan for AssetCore, an asset management app (Express + TypeScript + Postgres API, React app). Do not re-audit or redesign; follow the plan.

Read these first, fully, before touching code:
1. `audit/ngml-readiness-2026-12-08/IMPLEMENTATION-PLAN.md` (section 0 is binding for every task; then "Repo orientation", "Verification setup", "Decisions", and Wave 3)
2. `audit/ngml-readiness-2026-12-08/06-frontend-ui.md` (the reasons)
3. `audit/ngml-readiness-2026-12-08/OUT-OF-SCOPE.md` if it exists (do not fix these, only add new ones)
4. `apps/app/src/pages/admin/SitesTab.jsx` lines 125-140 (the confirm, try/catch and toast pattern several tasks copy)

State: Waves 1 and 2 are committed on `uat/ngml-readiness`; check the Status table for SHAs and for any task left blocked or skipped. Wave 2 added migrations after 0033; list them with `ls db/migrations | tail -5` and apply them to your dev database with `npm run migrate` before previewing.

Do: TASK-3.1, TASK-3.2, TASK-3.3, TASK-3.4, TASK-3.5, TASK-3.6, TASK-3.7, TASK-3.8, TASK-3.9, TASK-3.10, TASK-3.11, in that order. Stop after TASK-3.11.

Setup:
- `cd "/Users/malikkabir/Documents/Claude/Claude Code/AssetCore"`, then `git branch --show-current` (expect `uat/ngml-readiness`) and `git status --short` (expect only ` M deploy/docker-compose.dev.yml`). Anything else: stop and ask.
- Work directly on `uat/ngml-readiness`. Do not create a branch, do not push.
- `export TEST_DATABASE_URL=postgres://assetcore_app:assetcore_app@localhost:5432/assetcore_test` and `export TEST_DATABASE_URL_OWNER=<a local superuser URL on assetcore_test>`.
- Preview: `npm run dev:api` and `npm run dev:app` on a dev database seeded with `npm run seed:dev`. Since Wave 2 the seed refuses `NODE_ENV=production` and non-local databases; run it against localhost.
- Known traps: lint limit is 2 warnings inside `apps/app`; removing a field or import must leave nothing unused. Since Wave 1 a user flagged "must change password" is refused by the API with `password_change_required`; the seeded accounts are not flagged. Since Wave 2 a site-restricted account sees only its sites' defects and risks; use an unrestricted seeded role for the manual checks unless the task says otherwise. TASK-3.7 adds a migration: take the next free number when you write it.

Evidence: for each UI task, a before and an after screenshot at 1280px and 390px wide, saved to `audit/ngml-readiness-2026-12-08/evidence/wave-3/TASK-<id>-<before|after>-<width>.png`. For TASK-3.3, 3.5, 3.6 and 3.9, the new API test's name and pass line, and the mutation check line.

How to work:
- One commit per task. The title says what changes for a user in a plain sentence; the last line of the body is the task ID. No em dashes, in code comments and UI copy too. Never stage `deploy/docker-compose.dev.yml`.
- After every task: run the task's Verify, then `npm run check` from the repo root, and `npm run e2e` after TASK-3.4, 3.8 and 3.11. Read the result before committing. Update the Status table in the same commit.
- Decisions: TASK-3.1 needs Q13, 3.5 and 3.6 need Q12, 3.11 needs Q11. A task whose decision has no recorded answer is skipped and reported as "blocked: Q<n>".
- UI copy: sentence case, plain words, "System Admin" for the owner role.
- A task that conflicts with the code: stop and ask. A needed change outside the scope fence: log it in `OUT-OF-SCOPE.md` and skip it.
- If the session is running long, stop at a commit boundary, report, and say which task is next.

Finish: add one "Unreleased" entry to `CHANGELOG.md` for this wave. Show the evidence paths, the commits with task IDs, deviations, and anything added to `OUT-OF-SCOPE.md`. Then stop and wait. Do not push. When the owner approves, the next wave is Wave 4.

---

## Wave 4: Honesty items and the LOW batch

You are implementing an approved plan for AssetCore, an asset management app (React app on an Express + Postgres API). Do not re-audit or redesign; follow the plan.

Read these first, fully, before touching code:
1. `audit/ngml-readiness-2026-12-08/IMPLEMENTATION-PLAN.md` (section 0 is binding for every task; then "Repo orientation", "Verification setup", "Decisions", and Wave 4)
2. `audit/ngml-readiness-2026-12-08/06-frontend-ui.md`, Part 2 (UI-08, UI-13) and Part 3 (the LOW items)
3. `audit/ngml-readiness-2026-12-08/OUT-OF-SCOPE.md` if it exists (do not fix these, only add new ones)

State: Waves 1, 2 and 3 are committed on `uat/ngml-readiness`; check the Status table for SHAs and for any task left blocked or skipped. TASK-4.3 depends on TASK-2.4 and TASK-3.6: if one of those was skipped, leave out the matching line of TASK-4.3 (step 6 does not depend on them; the invite and location toasts do) and say so in the report.

Do: TASK-4.1, TASK-4.2, TASK-4.3, in that order. Stop after TASK-4.3.

Setup:
- `cd "/Users/malikkabir/Documents/Claude/Claude Code/AssetCore"`, then `git branch --show-current` (expect `uat/ngml-readiness`) and `git status --short` (expect only ` M deploy/docker-compose.dev.yml`). Anything else: stop and ask.
- Work directly on `uat/ngml-readiness`. Do not create a branch, do not push.
- `export TEST_DATABASE_URL=postgres://assetcore_app:assetcore_app@localhost:5432/assetcore_test` and `export TEST_DATABASE_URL_OWNER=<a local superuser URL on assetcore_test>`.
- Preview: `npm run dev:api` and `npm run dev:app` on a seeded dev database. For TASK-4.1 you also need a view with no spare parts: delete nothing; instead check the empty case by signing in to a second local database that was migrated and provisioned but not seeded, or by temporarily returning `[]` from `listSpareParts` in the browser session only (do not commit that).
- Known traps: this wave is copy and small UI; do not change any API route, permission or workflow. Lint limit is 2 warnings inside `apps/app`.

Evidence: a before and an after screenshot at 1280px and 390px wide for TASK-4.1, TASK-4.2 and steps 1, 4, 6 and 9 of TASK-4.3, saved to `audit/ngml-readiness-2026-12-08/evidence/wave-4/`. The output of the final grep in TASK-4.3.

How to work:
- One commit per task. The title says what changes for a user in a plain sentence; the last line of the body is the task ID. No em dashes in any sentence you write. Never stage `deploy/docker-compose.dev.yml`.
- After every task: run the task's Verify, then `npm run check` from the repo root; `npm run e2e` once at the end. Read the result before committing. Update the Status table in the same commit.
- Decisions: TASK-4.1 needs Q9 and TASK-4.2 needs Q10. A task whose decision has no recorded answer is skipped and reported as "blocked: Q<n>".
- A task that conflicts with the code: stop and ask. A needed change outside the scope fence: log it in `OUT-OF-SCOPE.md` and skip it.

Finish: add one "Unreleased" entry to `CHANGELOG.md` for this wave. Show the evidence paths, the commits with task IDs, deviations, and the full contents of `OUT-OF-SCOPE.md`. State which tasks in the whole plan are still todo, blocked or skipped. Then stop and wait. Do not push: deploying is the owner's call, and fast-forwarding `main` deploys to production. After the owner's go-ahead and deploy, the next step is a user acceptance round over the five NGML flows (see "After execution" in the plan).
