# AssetCore: readiness for NGML testing (2026-12-08)

App: AssetCore. Intent: Ready, with fixes. Baseline `main@3a5838b`. Fixes on `uat/ngml-readiness` (`4f8a19f`), not yet on `main`, not deployed.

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

## The answer

**Go with conditions.** As it stood on `main`, three of the five things NGML will test would have failed: their Excel file could not be uploaded at all, inspections did not schedule themselves, and no alert was ever emailed. All three now work on the branch and were driven end to end with NGML's own file. Nothing is live until the branch is deployed.

Conditions, in order:

1. Deploy the branch (your go-ahead: pushing `main` deploys to production). It carries migrations 0032 and 0033.
2. Set the mail server on the production host (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, and `APP_ORIGIN` as the address users open). Then sign in and press Notifications, Preferences, "Send me a test email". Without this, alerts stay in the app only and the page says so.
3. Check which accounts exist on the host. The two NGML evaluation accounts had a shared password printed in the repository; after deploy they must choose a new one at next sign-in. If the development seed accounts exist there, disable them (query in Owner actions).
4. Tell the testers three things: 26 rows of their sheet reuse an asset tag and are skipped until given unique tags; you are not notified about your own actions, so test alerts with two accounts; maintenance tasks and inspections should be assigned to a Supervisor or above for now (decision Q1).

Counts: 1 critical (mitigated, see S-01); 12 high, of which 10 are fixed and 2 are open (NEW-01 is decision Q1, S-02 is a check on the host); the medium and low items are listed below, fixed where a tester would meet them and planned otherwise. Tests: 361 API and 97 app tests pass, 21 of them new in this round; lint, typecheck, dead-code and both builds pass.

## Round 2: the owner's replies (same day)

The owner answered the decisions and added requests; all are on the branch. The full list with commits is in `REQUESTS.md` rows 9 to 18.

- Q1 accepted: whoever a task or inspection is assigned to can complete it (`cab91a3`).
- Q3 changed: every kind of alert is emailed by default, including status changes and comments (`fcec718`).
- Q5 changed: an Admin can edit organisation details and currency; a Manager cannot (`fcec718`, checked 200 and 403).
- Q6 changed: the two evaluation accounts are disabled, not just forced to a new password, unless they are an organisation's only System Admins (`fcec718`).
- New: the import says what to fix and offers the rows as a file; a centre-screen tick confirms creations and uploads; assets without maintenance dates are marked and filterable (`fb9cbb9`).
- New: the audit log records sign-ins, failed sign-ins, sign-outs and password events, with IP address and browser on every entry and a details view (`dae25b2`).
- The invitation email now carries step-by-step instructions (`fcec718`).

Sweep for anything else missing: wave 1 of the plan is now done as well (TASK-1.2 to 1.11). Maintenance schedules can be viewed, edited and paused; inspection checklists are managed in the app; every notification has a tag, a preference and an Open link; "Forgot password" says when email is not set up; a forced password change is enforced by the server. Tests: 421 API and 107 app, all passing. Still open: waves 2 to 4 of the plan (hardening and polish, none blocking testing) and TASK-1.1 (the browser journey test).

Condition 3 becomes: after deploy, confirm you can sign in as the System Admin named in `deploy/instance.config.json` on the host. If the two evaluation accounts were the only System Admins there, the migration leaves them enabled (with a forced password change) so the organisation is never left without one; add yours first, then disable them under Admin, Users & Roles.

Tester note 3 no longer applies: work can be assigned to an Officer.

## What NGML will do, and what happens now

| They will | Before | Now | Checked |
|---|---|---|---|
| Upload the Excel sheet | Only a CSV in AssetCore's own column names was accepted. Their file failed on the file type, the headers, the dates, the status words, the missing categories, and the missing maintenance dates. | Assets, Import: choose the .xlsx, see a preview (84 ready, 26 skipped as repeated tags, nothing written yet), tick "Create the missing locations, sites and categories for me", import. Location RGDD, site Crown Flour and six categories are created with it. | reproduced in the browser |
| Create locations and sites | Worked. A second category or site with the same name was accepted, leaving two that cannot be told apart. | Works. A duplicate name is refused with "That name is already in use." | reproduced in the browser |
| Schedule maintenance | The schedule saved but its first task only appeared after the 06:00 job, so a tester saw nothing happen. | The first task is created at once when already due, the assignee is notified, and the message says when the next will appear. Each completed task rolls the schedule forward. | reproduced by API |
| Schedule inspections | One-off only. Nothing repeated and nobody was reminded. | "Repeats" on the inspection form (daily to yearly). Completing one schedules the next for the same inspector. Reminder the day before, and an overdue notice. | reproduced by API, form seen in the browser |
| Receive notifications | In the app only. The Email switches in Preferences did nothing. | In the app, and by email with a link to the item, for work assigned, maintenance and inspections due or overdue, and licences expiring. Each person can switch kinds off. | reproduced: 6 emails caught locally, links opened |

## Findings

| ID | Severity | Finding | Evidence | Level | Status |
|---|---|---|---|---|---|
| S-01 | CRITICAL | Two NGML accounts are owners with a shared password written in migration 0019 and the UAT notes | `db/migrations/0019_ngml_evaluation_accounts.sql:17-33`, `0020:16-21` | source-confirmed | Mitigated `4f8a19f` (must change at next sign-in). Open: remove the password from docs; enforce the change on the server (S-08) |
| IMP-01 | HIGH | NGML's Excel file cannot be imported | uploading the attached file | reproduced | Fixed `7561275` |
| INS-01 | HIGH | Inspections never repeat and nobody is reminded | `apps/api/src/routes/inspections.ts`, `apps/api/src/jobs.ts` at baseline | reproduced | Fixed `7f090fc` |
| UI-04 | HIGH | Email switches in Notification Preferences do nothing; no alert is ever emailed | `06-frontend-ui.md` UI-04 | reproduced | Fixed `7f090fc` |
| UI-01 | HIGH | Changing your password signs you out within the hour | `apps/api/src/auth/routes.ts` `/change-password` | reproduced | Fixed `82ac380` |
| S-03 | HIGH | Ten sign-ins from one office address in 15 minutes locks everyone out | `apps/api/src/auth/routes.ts` `loginLimiter` | source-confirmed | Fixed `82ac380` |
| UI-02 | HIGH | Admin and Manager can edit Organisation and Currency, and every save is refused | `apps/app/src/pages/Settings.jsx` `OrgTab`, `CurrencyCard` | source-confirmed | Fixed `82ac380` |
| UI-03 | HIGH | Bell count drifts and the Read label goes stale | `apps/app/src/lib/NotificationsContext.jsx` | source-confirmed | Fixed `7f090fc` |
| UI-05, UI-06 | HIGH | "Complete" and "Mark done" shown to roles the server refuses | `InspectionsPanel.jsx`, `maintenance/TasksTable.jsx` | reproduced as officer | Fixed `7f090fc` |
| UI-07 | HIGH | Links from the map, the scanner and analytics do not open the asset | `Scan.jsx`, `AssetMapPage.jsx`, `Analytics.jsx` | source-confirmed | Fixed `82ac380` |
| NEW-01 | HIGH | A task or inspection can be assigned to an Officer, who then cannot complete it | `packages/rbac/index.js` `officer`; seen in the browser as officer | reproduced | Fixed `cab91a3` |
| S-02 | HIGH | Development seed accounts with a known password may exist on the host | `scripts/seed-dev.mjs:12-48` | risk | Open: owner check on the host |
| MST-01 | MEDIUM | First maintenance task waits for the 06:00 job | `apps/api/src/routes/pmSchedules.ts` | reproduced | Fixed `7f090fc` |
| REF-01 | MEDIUM | Duplicate category and site names accepted | `routes/categories.ts`, `routes/sites.ts` | reproduced | Fixed `7561275` |
| UI-09 | MEDIUM | A maintenance notice opens the page with nothing selected | `Maintenance.jsx` | source-confirmed | Fixed `7f090fc` |
| UI-11 | MEDIUM | Defects: filtering by Resolved or Closed shows nothing | `Defects.jsx` `setFilter` | source-confirmed | Fixed `82ac380` |
| S-15 | MEDIUM | Sign-in tokens written to the server logs | `apps/api/src/logger.ts` | reproduced | Fixed `82ac380` |
| S-14 | MEDIUM | Import body size limit too small for a real register | `apps/api/src/app.ts` | source-confirmed | Fixed `7561275` |
| UI-16 | MEDIUM | Maintenance schedules cannot be edited and are hidden once tasks exist | `06-frontend-ui.md` UI-16 | source-confirmed | Open (plan, wave 1) |
| UI-17 | MEDIUM | Inspection checklist templates cannot be created in the app | `06-frontend-ui.md` UI-17 | source-confirmed | Open (plan, wave 1) |
| S-06 | MEDIUM | "Forgot password" says nothing when the server cannot send email | `03-security.md` S-06 | source-confirmed | Open (plan, wave 1); goes away once SMTP is set |
| S-08 | MEDIUM | Forced password change is enforced by the screen only, not the server | `03-security.md` S-08 | source-confirmed | Open (plan, wave 1) |
| others | MEDIUM, LOW | S-04, S-05, S-07, S-09 to S-13, S-16, UI-08, UI-10, UI-12 to UI-23, copy items | `03-security.md`, `06-frontend-ui.md` | source-confirmed or risk | Open (plan, waves 2 to 4) |

## What passed and is worth keeping

- Every tenant route has a capability gate or is on a reasoned open list, and a test fails if a new one is added without either (`apps/api/test/routeGates.test.ts`).
- Tenant isolation is enforced by the database, not only the API; role downgrade takes effect on the next request.
- The server refuses to start without a real `JWT_SECRET` and database password; provisioning creates random temporary passwords.
- Creating locations, sites and categories, work orders, the maintenance cycle and in-app notices worked before this round.

## Decisions (applied as recommended unless you say otherwise)

- **Q1. Who completes assigned work?** An Officer can be assigned a maintenance task or inspection but cannot mark it done. Options: (a) let anyone complete work assigned to them, checked on the server; (b) leave it, and assign only to Supervisors and above. Recommended: (a). Not yet built; until then testers assign to Supervisor or above.
- **Q2. Maintenance dates on import.** Made optional, with a note per asset. NGML's file has none for 83 of 84 assets. Applied.
- **Q3. Which alerts email by default.** Work assigned, maintenance and inspections due or overdue, licences expiring: on. Status changes and comments: app only. Applied.
- **Q4. Import may create missing locations, sites and categories.** Only for people who manage the organisation, only when they tick the box in the preview. Applied.
- **Q5. Organisation and currency settings.** Owner only, matching what the server always enforced. Applied. Say if Admin should be able to edit them and the server rule will change instead.
- **Q6. The two NGML evaluation accounts.** Asked for a new password at next sign-in (migration 0033). Applied on the branch. Alternative: disable them and invite the two people properly.

The plan carries twelve further decisions for the open items (lockout threshold, who sees a reset link, what a site-restricted member sees, and so on), each with a recommendation. None blocks NGML's testing. Note the plan numbers its decisions separately: its Q1 is this report's Q1.

## Inputs only you can supply

1. Mail server details for the production host (host, port, user, password, from address).
2. From NGML: unique asset tags for the 26 rows that reuse one. The import preview lists them by row number.
3. Your go-ahead to merge the branch to `main` and deploy.

## Owner actions on the host

- Set the `SMTP_*` values and `APP_ORIGIN`, restart, send the test email.
- Run `select email from users where email like '%@ngml.example' or email = 'admin@assetcore.io';` and disable any that come back.
- Confirm the `assetcore_app` database password is not the default (S-10).

## Needs manual verification

- Email delivery through the real mail server (only a local catcher was used).
- That `deploy.sh` on the host never runs `scripts/seed-dev.mjs`.
- The new screens on a phone (import preview, notification preferences, inspection form).

## Coverage

Driven end to end on a local copy: import (browser), locations and sites (browser), maintenance scheduling, inspection scheduling and reminders, in-app and email notices, sign-in and password change (API). Seen in the browser as owner and as officer at desktop width. Read in full for security and UI by two reviews (`03-security.md`, `06-frontend-ui.md`), which ran no code; their fixed items were re-checked after the fix. Not reached: the production host, `apps/admin`, phone and tablet widths this round, theme contrast. Commands: `npm run check` (lint, typecheck, knip, builds, 97 app tests, 361 API tests), all passing at `4f8a19f`. No tool failed to run.

Plan for what is open: `IMPLEMENTATION-PLAN.md`, started from `SESSION-PROMPTS.md`.
