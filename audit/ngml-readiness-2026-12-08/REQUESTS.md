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
| 19 | Use SendGrid (or Resend) for email with the owner's free account | Partly done. The key is in the ignored local `apps/api/.env` only. SendGrid accepts the key but answers "Maximum credits exceeded" and has no verified sender, so nothing can be sent from this account yet. Owner action needed (see report). |
| 20 | Admin section: log of all emails with delivered, opened, bounced, failed, and a resend button | Done. Admin, Email Log; migration 0037; SendGrid signed Event Webhook at `/api/webhooks/sendgrid`. Statuses past Sent need a public address and the verification key. |
| 21 | Users & Roles: status of the email for pending invites | Done. "Invite pending" status, the invitation email's status and time, and Resend invite. |
| 22 | Push and merge to origin/main when done | Done `2316b19`. GitHub check passed; the deploy run failed: the server did not answer on SSH. |
| 23 | Add Resend tracking | Done. `RESEND_API_KEY` sends through Resend's API; signed reports at `/api/webhooks/resend` move the email log. Tested with simulated signed reports only: no Resend account was available. |
| 24 | Setup wizard stuck on "That name is already in use" and returns to onboarding | Done. Existing sites and categories are accepted; the app re-reads the organisation before leaving the wizard. Covered by `Onboarding.test.jsx`. |
| 25 | Licence banner covers the search bar and other items; put it above them | Done. The banner reserves its own height; seen in the browser at desktop and phone width. |
| 26 | Protect the app from agents, LLM crawlers and site tools: block automated tools (4) and tell crawlers to stay out (5) | Done, except the bot check on sign-in, which needs a Cloudflare account. robots.txt, no-index headers, crawler and scripted-browser refusal in nginx and the API, per-person request limit. |
| 27 | Track what users do, for improvement (pages, time, searches, clicks, errors, unused features) | Done. Admin, Usage; migration 0038; 90-day retention; sign-in notice. Not built: forms started and abandoned. Named-person tracking was assumed, the owner did not choose. |
| 28 | Follow one person: last 500 actions, search and filter by name, date range and other filters; admin only; pick from all members; usage and audit in one timeline; export | Done. Admin, Usage, Activity. "Admin only" was read as the System Admin and Admin roles, enforced in the API and the menu. |
| 29 | Import: a way to create the missing categories, locations and sites, then import | Done. It existed for System Admin, Admin and Manager only; now offered to anyone who can import, except people limited to certain sites. The attached sheet also has 26 rows that repeat an earlier asset tag: that is in the file. |
| 30 | Live site takes forever to load | Cause: 911 KB script sent uncompressed over a server link at 15 to 35 KB a second. nginx compression and caching added; pushed without an nginx test at the owner's choice. The slow link itself is not fixed. |
| 31 | Invite: show the animated tick, not the link | Done. The link dialog remains only for when the email could not be sent. |
| 32 | Asset detail pane should use the full height, up to the top bar | Done. |
| 33 | Delete selected assets, or other actions on a selection; admin only | Done as archive: Delete for System Admin and Admin, Restore from Archived. Permanent deletion is not built: an archived asset keeps its tag, so the same tag cannot be imported again. |
| 34 | Make someone Admin but take away Usage and Audit Log (a Take away list) | Done. System Admin only; enforced on every request. |
| 35 | Admins must not add System Admins or see them in the list | Done. Also left out of Usage. The audit log still shows what System Admins did. |
| 36 | Hide System Admins from the pickers too | Done: assignee, operator and approver pickers. An approval rule that routes to the System Admin role still reaches them. |
| 37 | Main page not kept by browsers after a deploy | Done: index pages sent no-cache. |
| 38 | Show in Usage if someone took a screenshot | Done as signs: Print Screen (Windows), print or PDF, copied text length. True screenshots cannot be seen by a browser. |
| 39 | Repeated AINs in the Crown Flour sheet: a numbering system, a corrected sheet with old_ain, and import changes | Done. Sheet kept out of the repo (client data). Import: old_ain renames, Update these assets, [clear], Number the repeats. |
| 40 | Delete archived assets forever, Admins only; others told to ask an Admin | Done. Assets with work against them stay archived. |
| 41 | Tell people with the app open that a new version is ready, with a button to refresh | Done: bottom-right card, checked every 5 minutes and when the tab comes back into view. |
| 42 | David S. (Admin) import refused on every row: "row-level security policy" | Fixed: a site-limited Admin can import into a site the import creates; rows for sites outside their scope say so in words. |
| 43 | The person who creates a site should get access to it | Done: site-limited creators get the site (and a location they create) added to their access, from Sites, Locations or an import. Audited. |
