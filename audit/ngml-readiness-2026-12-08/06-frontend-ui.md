# 06 - Frontend UI audit (tenant app)

Date: 2026-12-08. Method: read-only code review of `apps/app/src`, compared with `apps/api/src`, `packages/rbac/index.js` and `db/migrations`. Nothing was run; no source file was changed.

Paths: frontend paths are relative to `apps/app/src`, API paths to `apps/api/src`, unless they start with `db/` or `packages/`.

Severity: HIGH = a tester hits it on a normal path and it looks broken. MEDIUM = hit on a less common path, or confusing rather than broken. LOW = polish.

---

## Part 1 - Sign-in, settings, notifications, role gating

### UI-01 HIGH - Changing a password ends the session within the hour
`POST /auth/change-password` revokes every refresh token for the user, including the one in the current browser, and issues no replacement (`auth/routes.ts:198-205`). The access token lasts 60 minutes (`config.ts:10`). When it expires the silent refresh fails and the user is put back on the sign-in page, losing any unsaved form. Every invited tester goes through the forced password change on first sign-in (`pages/ForcePasswordChange.jsx:30-32`), so every tester hits this in their first session. Same from Settings → Change password (`pages/Settings.jsx:67`).
Fix: issue a fresh session after the revoke (`issueSession(res, user)`), return the new access token, and have the client store it.

### UI-02 HIGH - Admin and Manager can edit Organisation and Currency in Settings, and the save is always refused
Both cards enable their fields and Save button on `can('org:manage')` (`pages/Settings.jsx:213`, `:341`), which Admin and Manager hold. `PATCH /org` has no capability check and relies on the database policy, which allows updates only for the `owner` role (`routes/org.ts:60-62`; `db/migrations/0001_baseline.sql:889-891`). Result: a 403 after filling the form.
Fix: gate both cards on the owner role, or move these fields behind a capability-checked endpoint as `/org/settings` already is.

### UI-03 HIGH - Notification detail pane goes stale and the bell count drifts
Clicking an unread row marks it read on the server, but the detail pane keeps the old object: it still says "Unread" and offers "Mark as read" (`pages/Notifications.jsx:80,109-114,229,242-244`). Pressing that subtracts from the bell a second time; "Mark as unread" adds one per click (`lib/NotificationsContext.jsx:43-55`). The count corrects itself at the next 30-second poll.
Fix: keep `selectedId` and derive the selected row from the list; change the count only when the read state actually flips.

### UI-04 HIGH - The "Email" column in Notification Preferences does nothing
The toggle is saved (`pages/Notifications.jsx:272,284`; `routes/notifications.ts:65-78`) but nothing reads it: the SQL that produces notifications checks only `in_app`, and `sendMail` is used only for invite and password-reset mail.
Fix: hide the Email column for UAT or mark it "not yet available".

### UI-05 HIGH - "Complete" on inspections is offered to roles the API refuses
The Complete button has no capability check (`components/InspectionsPanel.jsx:546-548`); the save needs `inspection:update` (`routes/inspections.ts:149`). Officer (can create inspections) and Manager (holds neither inspection write capability, `packages/rbac/index.js:61-74,109-118`) fill the whole completion form and then get "Your role does not allow that."
Fix: gate the button on `can('inspection:update')`, else open read-only. Decide whether Officer and Manager should hold the capability.

### UI-06 HIGH - "Mark done" on PM tasks is offered to every role that can read them
`onComplete` is passed unconditionally (`pages/Maintenance.jsx:213`; `pages/maintenance/TasksTable.jsx:53-55`), but `PATCH /pm-tasks/:id` needs `pm:update` (`routes/pmTasks.ts:75`). Officer, HSE officer, both directors, Auditor and Viewer are refused after filling the modal.
Fix: pass `onComplete` only when `can('pm:update')`, as `onAssign` already does.

### UI-07 HIGH - "Open in registry" after a scan, and clicking an asset on either map, lands on the unfiltered asset list
Scan (`pages/Scan.jsx:210`) and Asset Map (`pages/AssetMapPage.jsx:127`) navigate to `/assets?ain=…`; the Analytics map and "Assets taking the most attention" table navigate to `/assets?focus=…` (`pages/Analytics.jsx:155,266`). The Assets page reads only `status`, `health` and `id` from the URL (`pages/assets/AssetsPage.jsx:43,47,91`), so neither parameter does anything: the tester sees the whole register with nothing selected. Analytics tells the user "Click an asset to open its record" (`pages/Analytics.jsx:142`).
Fix: navigate with `?id=${a.id}` (all four call sites have the id), or teach AssetsPage to resolve `ain`.

---

## Part 2 - Dead ends and missing pieces

### UI-08 MEDIUM - Warehouse Inventory is "Coming soon", but other screens depend on it
`/spare-parts` renders `ComingSoon` (`App.jsx:76-77`) and the sidebar entry is inert (`routes.js:31`, `components/Sidebar.jsx:45-48`), although a full `pages/SpareParts.jsx` exists and the API is live. Knock-on effects a tester will see: the work-order "Add a part…" picker lists only catalogue parts and is empty on a clean instance (`pages/work-orders/detailSections.jsx:204-211,266-267`); low-stock notifications have nowhere to link (`lib/notificationLink.js:13-20`). With the sidebar collapsed the "Soon" tag is hidden (`packages/ui/index.css:166`), leaving an icon that does nothing.
Fix: seed parts for UAT or route the real page; otherwise hide the Parts section on work orders and suppress low-stock notifications.

### UI-09 MEDIUM - A PM-task notification opens Maintenance with nothing selected
`lib/notificationLink.js:15` links to `/maintenance?id=…`, but the PM list never reads the id; it is passed only to the embedded Inspections and Compliance panels (`pages/Maintenance.jsx:46,231,235`). Completed tasks and tasks due more than 30 days out are not in the list at all (`pages/Maintenance.jsx:69-71`).
Fix: open or scroll to the linked task and widen the filter when an id is present.

### UI-10 MEDIUM - Some notification kinds have no "Open" button, no label and no preference
Escalation notifications about a defect and low-stock notifications have no route (`lib/notificationLink.js:13-20`; emitted from `db/migrations/0027…sql:586-596`, `0022…sql:503-507`). Approval, escalation and low-stock kinds are missing from `KIND_META` and `PREF_KINDS`, so they show a grey "Notification" tag and cannot be switched off (`pages/Notifications.jsx:10-24,58-74`; emitted at `routes/approvals/direct.ts:70,77,112,153,208`, `routes/approvals/matrix.ts:96,159`, `approvalRouting.ts:162`).
Fix: add the five kinds to both tables; add `defect: /defects?id=` and read it in `Defects.jsx`.

### UI-11 MEDIUM - Defects: filtering by Resolved or Closed always returns nothing
"Still outstanding" is ticked by default (`pages/Defects.jsx:304,391`) and the API applies it together with the status filter (`routes/defects.ts:77-80`).
Fix: untick or ignore `open` when a specific status is chosen.

### UI-12 MEDIUM - Dashboard buttons that bounce straight back for some roles
The Export button is shown to everyone (`pages/Dashboard.jsx:157`) but `/export` needs `report:read` (`routes.js:36`); an Officer is redirected to the dashboard, so the button appears to do nothing. The "Nearing End of Life" card always links to `/depreciation` (`pages/Dashboard.jsx:207`), which Supervisor, Officer and HSE officer cannot open (`routes.js:34`). Related: the API would let an Officer export assets, work orders, inspections and defects (each dataset checks its own read capability, `exports/datasets/*.ts`, `routes/exports.ts:24-25`), but the page is hidden from them.
Fix: hide the button and drop the card link when `canOpen` fails; consider opening Export to any role with at least one exportable dataset.

### UI-13 MEDIUM - Integrations page promises things that do not exist
Open to every role from the sidebar (`routes.js:40`). The Termii toggle says "SMS notifications will be sent" (`pages/Integrations.jsx:168`) but nothing sends SMS (`routes/integrations.ts` only stores config). "Sync asset master" / "Send test SMS" is permanently disabled (`:191`). The note says the RFC password / API key "is stored in this database and never displayed after entry" (`:31,54`), but there is no field to enter one (`:26-30,51-53`). A "Connector wiring" box at the bottom is a developer note (`:251-256`).
Fix: hide the page for UAT, or reword to "configuration only - not yet active" and remove the secret note and the wiring box.

### UI-14 MEDIUM - Work order "Estimated cost" is saved as the actual cost
The form field labelled "Estimated cost" writes `cost_cents` (`pages/work-orders/WorkOrderForm.jsx:45,69,159`), which the API defines as actual cost (`routes/workOrders/core.ts:22-27`); the detail panel then shows it as "Cost" (`WorkOrderDetail.jsx:141`). `estimated_cost_cents` is never sent.
Fix: send `estimated_cost_cents` from this field; add a separate actual-cost input at close.

### UI-15 MEDIUM - A draft sent to a named approver can be approved by anyone who can move work orders
The detail panel and board still offer Approve / Dismiss on a draft to anyone with `wo:transition`, including the Officer who raised it (`WorkOrderDetail.jsx:118-120,157-168`; `WorkOrderBoard.jsx:45`); the API moves it without checking for a pending approval (`services/workOrders.ts:186-188`).
Fix: hide draft transitions while an approval is pending, and refuse server-side.

### UI-16 MEDIUM - PM schedules cannot be edited, and vanish from view once tasks exist
The schedules list (with Archive) renders only when no tasks are due in the next 30 days (`pages/Maintenance.jsx:204-215`); there is no edit call (`lib/db/pmSchedules.js:1-13`) although `PATCH /pm-schedules/:id` exists (`routes/pmSchedules.ts:73`).
Fix: add a Tasks / Schedules toggle and an edit modal.

### UI-17 MEDIUM - Inspection checklist templates cannot be created in the app
Only listing is wired (`lib/db/inspections.js:47-49`); the Checklist select on New Inspection is empty unless templates are seeded (`components/InspectionsPanel.jsx:105-111`). API routes exist (`routes/inspections.ts:294,319,337`).
Fix: seed NGML templates before UAT, or add template management.

### UI-18 MEDIUM - Sites without a location cannot be picked on the asset form
A site can be saved with Location "- Unassigned -" (`pages/admin/SitesTab.jsx:26,57-61`); the asset form requires a location and lists only that location's sites (`pages/assets/AssetModal.jsx:65,111-112,223`). Archiving a location leaves its sites pointing at it (`routes/locations.ts:85-88`), with the same result, while the confirm says sites "lose their location link" (`pages/admin/LocationsTab.jsx:20`).
Fix: require a location on sites; on archive, null the link or refuse while sites exist.

### UI-19 MEDIUM - Manufacturer, model, serial number and tags typed on the asset form export blank
The form writes them into `specs` only (`pages/assets/AssetModal.jsx:30,34,78-80,87`); the export reads the real columns (`exports/datasets/assets.ts:24,41`); CSV import writes both (`services/assetImport.ts:105-134`).
Fix: send the four as top-level fields as well.

### UI-20 MEDIUM - Buttons that fail silently, and destructive actions with no confirmation
Defect "Move it on" and Archive (`pages/Defects.jsx:336-346`), risk Archive (`pages/Risks.jsx:370`) and approval-rule Retire (`pages/Approvals.jsx:315`) have no try/catch and no confirm. The approval Matrix tab shows an empty table if the rules fail to load (`pages/Approvals.jsx:309-312`). A work order that fails to load from a deep link renders nothing (`WorkOrderDetail.jsx:30,90`).
Fix: wrap in try/catch with `toast.error(errorText(e))`, confirm first, add error states.

### UI-21 MEDIUM - Defect "Deferred" is a one-click status, bypassing the deferral approval below it
`pages/Defects.jsx:528-529` offers every other status as a quick button; `routes/defects.ts:140` accepts any status.
Fix: drop `deferred` from the quick buttons or refuse it without an approved deferral.

### UI-22 MEDIUM - Calendar entries and the defect's work-order reference open the list, not the record
Calendar chips and day rows navigate to `/work-orders`, `/maintenance` or `/inspections` with no id (`pages/Calendar.jsx:17-19,215,238`) although each event carries its id and two of the three pages read `?id=`. The work-order ref on a defect row goes to `/work-orders` (`pages/Defects.jsx:443`).
Fix: append `?id=${e.id}` / `?id=${d.work_order.id}`.

### UI-23 MEDIUM - Work orders close with one click and no completion report
The API carries hours, planned and actual dates, completion notes, root cause, failure mode and downtime (`routes/workOrders/core.ts:27-31,43-58,309-314`); none has a UI (`lib/db/workOrders.js:35-37`; `WorkOrderDetail.jsx:163-167`). Analytics MTTR and downtime depend on these.
Fix: add a close dialog that posts `report`, or state it as out of UAT scope.

---

## Part 3 - Copy and polish (LOW)

- **UI-24** Devices empty state names internals: "The ingest-telemetry Edge Function receives readings and writes to telemetry_readings" (`pages/Devices.jsx:305`); no ingest endpoint exists (`routes/devices.ts`). Rewrite.
- **UI-25** Inconsistent terms: "Org Owner" where the role is "System Admin" everywhere else (`pages/Settings.jsx:254,327,369`; `pages/Onboarding.jsx:77`); approval-rule form says "In naira" beside an org-currency symbol (`pages/Approvals.jsx:258`); page title "Asset Registry" under a sidebar item and breadcrumb "Assets" (`pages/assets/AssetsPage.jsx:148,154`); notification detail shows raw entity type such as "pm task event" (`pages/Notifications.jsx:228`).
- **UI-26** Inviting an email that already has an account says "Invite sent" though no email goes out (`pages/admin/UsersTab.jsx:122-123`). The role dropdown offers "System Admin" to non-owner admins, which the API refuses (`pages/admin/UsersTab.jsx:20`; `routes/orgMembers.ts:88`).
- **UI-27** "Profile photo coming soon" under the avatar in Settings (`pages/Settings.jsx:84`).
- **UI-28** No success message after archiving a location or site or deleting a category (`pages/admin/LocationsTab.jsx:21`, `SitesTab.jsx:132`, `CategoriesTab.jsx:21`); deleting a category silently clears it from every asset that used it (`CategoriesTab.jsx:20`; `routes/categories.ts:61-69`).
- **UI-29** Fields the API accepts but no form offers: asset criticality, lifecycle status, supplier, warranty expiry, notes (`pages/assets/AssetModal.jsx:88-106`); site latitude/longitude (`pages/admin/SitesTab.jsx:17,26`); defect assignee (`pages/Defects.jsx:63-73`). An inspection cannot be edited or cancelled after creation (`components/InspectionsPanel.jsx:545-554`).
- **UI-30** Validation refusals show only the generic "Some of what was entered is not valid" (useful life 0, part quantity blank: `AssetModal.jsx:98,274`; `detailSections.jsx:157`). Failed deep links to an approval or defect close silently (`pages/Approvals.jsx:438`, `pages/Defects.jsx:333`). A failed load of notification preferences shows defaults as if saved (`pages/Notifications.jsx:103-106`). Assignee pickers hide a failed user load as an empty list (`pages/Maintenance.jsx:76`, `InspectionsPanel.jsx:386`, `WorkOrdersPage.jsx:59`).
- Other small items: status and assignee on work orders are independent ("Move to Assigned" with nobody assigned, `WorkOrderDetail.jsx:163-167`); retrying a failed "raise as defect" after an inspection save can duplicate defects (`InspectionsPanel.jsx:206-227`); "Clear filter" on Maintenance is a full page reload (`pages/Maintenance.jsx:193`); "Overdue WOs" card links to all open work orders (`pages/Dashboard.jsx:201`); "PM Compliance" row links to compliance audits (`pages/Dashboard.jsx:276`).

---

## Checked and found sound

- **No invented data.** Dashboard, Analytics, Integrity, Depreciation, Compliance and Calendar read only from the API; no fixed numbers, sample rows or fake names remain (grep for sample/demo/mock/lorem plus a read of `Dashboard.jsx` and `Analytics.jsx`).
- **Error codes.** Every code the API returns has a sentence, through `lib/errors.js`, `DIRECT_ERROR_TEXT` (`lib/db/approvals.js:68-79`) or a per-screen override. Unknown codes fall back to a plain sentence, never the raw code. Only `use_transition` and `invalid_initial_status` are unmapped, and the UI cannot trigger either.
- **Toasts.** No success toast fires before the awaited call returns in the pages read. Empty catch blocks are limited to optional lookups and local storage.
- **Form ↔ API parity.** No form sends a field the API rejects and no select offers a value outside the API enum, for assets (form, import, transfer), locations, sites, categories, PM schedules and tasks, maintenance completion, inspections, work orders (create, edit, transitions, tasks, parts, comments, attachments), defects, risks, compliance licences/audits/findings, users/invites/access, org configuration, approval rules, escalations, profile, devices and integrations.
- **Routing and sidebar.** One `ROUTES` table drives both, so a menu item and its page cannot disagree. No sidebar item is shown to a role whose page load the API refuses.
- **Money.** Every figure goes through `lib/money.jsx` with the organisation's currency.
- **Dates.** en-GB throughout; "today" is the local date (`lib/dates.js`).
- **Leftover SaaS wording.** None found (trial, subscription, pricing, upgrade, billing, plan).
- **List states.** Assets, Work Orders, Maintenance, Export, Integrity, Analytics, Devices, Users and Notifications have loading, empty and error states. No unguarded `.map` on possibly-null data was found.
- **Bell.** Polls every 30 seconds and on window focus; Topbar and Sidebar share one count (fault in UI-03 aside).
- **In-app notification preference** is persisted and honoured by the notification producers.

## Not checked

- Nothing was run, so runtime-only faults (layout, timing, browser differences) are not covered.
- `components/CompliancePanel.jsx`, `pages/Depreciation.jsx`, `pages/Risks.jsx` and `pages/admin/AuditTab.jsx` were read for payloads, gating and states, not line by line for layout or copy.
- The database policy in UI-02 was confirmed in `0001_baseline.sql`; later migrations were searched for `org_update` and none replaces it.
