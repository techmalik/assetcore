# Requests from the owner (NGML readiness, 2026-12-08)

| # | Ask | Status |
|---|---|---|
| 1 | Upload the Excel sheet and see how assets load | Done. Was failing; rebuilt. 84 assets load from NGML's file, 26 repeated tags are reported. Needs NGML to supply unique tags for those 26. |
| 2 | Create locations and sites | Done. Works; duplicate names are now refused; the import can also create them. |
| 3 | Maintenance schedules itself | Done. First task appears at once; daily job continues the cycle. Open: schedules cannot be edited after creation (plan). |
| 4 | Inspections schedule themselves | Done. Was missing; added repeat frequency, next inspection on completion, reminders. Open: checklist templates cannot be created in the app (plan). |
| 5 | In-app notifications | Done. Working; bell count and stale label fixed. |
| 6 | Email notifications | Built and verified locally. Not live until SMTP is set on the server (owner action). |
| 7 | Go over workflows, alerts, bugs, features, accounts, account types, security, access, messages, displays, UI | Done as two reviews (`03-security.md`, `06-frontend-ui.md`); the ones a tester would meet are fixed, the rest are in the plan. |
| 8 | Make sure everything is good to go | Verdict: go with conditions. See `AUDIT-REPORT.md`. |
| 9 | Import should say what was found and what to do next, e.g. the records to fix | Done `fb9cbb9`. Grouped next steps with row numbers, and a rows-to-fix download. Seen in the browser. |
| 10 | Centre-screen animated green tick on success, in relevant places only | Done `fb9cbb9`. Import, asset, location, site, category, work order, inspection, schedule, defect, risk, part, licence, audit, uploads, approvals, invitations. Seen in the browser on import. |
| 11 | Are maintenance and inspection alerts sent automatically at a threshold? | Answered: yes (7 days before due, when overdue, health at 50% and 30%, licences, low stock). Email needs SMTP on the host. |
| 12 | Q1: assignee completes their own work | Done `cab91a3`, 20 tests. |
| 13 | Assets imported without maintenance dates should be marked incomplete | Done `fb9cbb9`. Banner, filter, badge, "Add dates". Officers cannot edit assets; Supervisor and above can. |
| 14 | Email status changes and comments too | Done `fcec718`: every kind emails by default. |
| 15 | Admin can edit organisation and currency | Done `fcec718`. Checked: Admin 200, Manager 403. |
| 16 | Remove the two NGML accounts; one admin account the owner manages; testers added by invitation | Done `fcec718`: both disabled by migration 0034 unless they are the only System Admins. Invitation email rewritten and checked. Open: which account on the host is the owner's (see report). |
| 17 | Audit log: sign-ins, IP, computer and browser details in the entry's details | Done `dae25b2`. Seen in the browser. |
| 18 | Check for anything else missing | Done: schedules editable, checklist templates, notice links, forgot-password and forced password change (see report). |
