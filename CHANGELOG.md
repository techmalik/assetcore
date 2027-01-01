# Changelog

All notable changes to AssetCore are recorded here, starting from the
first licensed release shipped to a client (NGML).

## Unreleased

- **Checklists that match the client's own inspection forms.** A checklist can
  now have sections, numbered the way a form numbers them (2.1, 2.2), and an
  item can ask for a reading, such as a measured resistance. A checklist can
  be answered Yes / No / N/A in place of Pass / Fail / N/A; a No counts as a
  failed item and can be raised as a defect. Its cautions are shown to the
  inspector as **Before you start**.
- **The procedure travels with the checklist.** The work instruction a
  checklist was taken from (PPE, tools, hazards) is attached to it, Word or
  PDF, and opened from any inspection raised with it.
- **The right checklist for the asset.** A checklist names the asset types it
  is for. Raising an inspection for an asset offers only the checklists for
  its type, and picks the checklist when there is exactly one.
- **Five checklists ship with the app.** Field inspection of earthing
  systems, gas turbine meters, UPS systems, water bath heaters and water
  pumps, each with its procedure document attached. They are there from the
  first sign-in and are the organisation's to edit, deactivate or delete; a
  deleted one is not put back by an update.
- **Add checklists from Excel.** Integrity, Inspections, Checklists has
  **Download the template** and **Import from Excel**: one sheet per
  checklist, one row per item. Anything wrong is reported by sheet and row,
  and a checklist whose name is already in use is left as it is.
- **A PDF report of any inspection, work order, maintenance task or defect.**
  Each has a **PDF** button. The report carries the organisation's logo and
  name, the record's details, and lines to sign and date; its footer names
  who generated it (name and email), when, and the page number. A completed
  inspection prints its checklist with every answer, reading and remark, its
  findings, and the defects it raised. One not yet done prints as a blank form
  to fill in by hand where there is no connection. Each download is recorded
  in the audit trail.
- **The logo on reports can be changed.** Settings, Organisation, **Logo on
  PDF reports**: upload a PNG or JPEG, or go back to the built-in one.
- The Complete Inspection form shows the station and the asset's maker, model
  and serial number, so they are not typed in again.

- **Settings in tabs.** Profile, Password, Organisation, Currency and Licence
  each have their own tab, instead of cards stacked under two.

- **Setup reminders on the dashboard.** An administrator sees what is left to
  set up: asset types with no Category and sites with no station operator.
  Each line opens the Admin tab that fixes it and can be
  dismissed; a dismissed line comes back only if its count goes up.
- **A click on a notification opens the record.** It used to take a second
  click on a small Open link.

- **One work order for several assets.** The work order form takes more than
  one asset, and the assets list has **Raise work order** for the ticked rows.
  It makes one work order per asset, raised together as a set, so each asset
  keeps its own job, history, parts and completion report. Any job in the set
  lists the others, and **Start work** and **Close** can be applied to all of
  them at once; a job that has already moved on is left as it is. Up to 50
  assets a set. A set is not sent for approval when it is raised.

- **One email, however many assets.** Notices of the same kind waiting for the
  same person now go out as one email that lists them ("12 maintenance tasks
  are due soon"), instead of one email each. Nothing changes in the app: every
  notice is still in the bell with its own link. A single notice is emailed as
  before.
- **Approval notices to everyone involved.** Each step of a request (sent,
  step approved, forwarded, returned, sent again, accepted, rejected,
  discarded, withdrawn) is now told to the requester, everyone who has acted on
  it, and the people on the record it is about, such as the technician doing
  the job. Withdrawing a request used to tell nobody. These arrive as
  **Approval progress**, which can be switched off under Notifications,
  Preferences.
- **Station operators and site staff.** A site can name one or more **station
  operators** (Admin, Sites). They, and the people whose access is set to that
  site, are told when an inspection or a maintenance task is raised, when it
  goes overdue, and when one is due soon with nobody assigned, alongside
  whoever it is assigned to.

- **Categories and Asset Types.** What was called a category (Valve,
  Compressor) is now an **Asset Type**, and each type belongs to a **Category**:
  the unit that looks after it. Every organisation starts with Electrical,
  Mechanical, Instruments, Civil, Safety and Audit. Add Asset asks for the
  Category first and then offers its types. Admin has a **Categories** tab and
  an **Asset Types** tab, and the assets list has a Category column and filter.
- **Import: `asset_type` and `category` columns.** The template now has both.
  A file made before this, whose `category` column holds types, still imports.
  A category the organisation does not have is an error on that row; categories
  are added under Admin, not created by a file.
- **Maintenance frequency on an asset.** Add Asset has Monthly, Quarterly,
  Half-yearly and Yearly. Picking one works the next maintenance date out from
  the last, and keeps a recurring schedule for the asset under Maintenance, so
  tasks and reminders follow without setting one up by hand. Changing the
  frequency changes that schedule; clearing it pauses it.
- **Reports by category, asset type and equipment.** Every export that is about
  assets can be narrowed by Category, Asset Type and one asset, on top of
  location, site, status and dates. Analytics has the same five filters.

- **Work orders move by themselves: Open, WIP, Closed.** A raised job now reads
  **Open** (was New) and one being worked on reads **WIP** (was In Progress).
  Ticking the first checklist step moves an Open or Assigned job to WIP, and
  there is a **Start work** button for a job with no checklist. Ticking the
  last step offers to close the job; it never closes by itself, because closing
  takes the parts out of stock. Closing now asks what was done, hours worked
  and downtime, which is what the reliability figures on Analytics read.
- **An asset stays Under Maintenance until its job closes.** It used to go back
  to Operational when the job paused for parts or for the final check.
- **Non-Operational and Inactive statuses.** Offline is now shown as
  **Non-Operational**, and **Inactive** can be picked on an asset (it was set
  only by shutting a site down). Reopening a site restores only the assets the
  shutdown switched off; one set Inactive by hand stays Inactive.
- **A slide bar that is always in reach on wide tables.** The left-right bar
  now stays at the bottom of the part of the table you can see, and is thick
  enough to drag. Before, it sat under the last row.

- **Health follows the maintenance dates again.** An asset with a last and
  a next maintenance date scores 100 on the day it was serviced, falling in a
  straight line to 0 on the day the next service is due (0 once overdue).
  Entering or changing the dates now moves the asset's score, and with it
  Network Health on the dashboard, straight away. An asset without both
  dates keeps the score worked out from inspections, defects, overdue work,
  risk and age until its dates are filled in. Under **Show the working** the
  asset panel says which of the two the score came from.
- **What you create, you can see.** Someone limited to certain sites or
  locations who creates a site (Sites, or an import) or a location now has it
  added to their own access, so they keep seeing it and its assets. Shown in
  the audit log as "Got access to what they created". A preview grants nothing.
- **Imports by someone limited to some sites.** An Admin limited to certain
  sites can now import into a site the same import creates; before, every row
  was refused with "new row violates row-level security policy". A row for a
  site they are not assigned to now says so in plain words.
- **"A new version is ready" notice.** After a deploy, anyone with the app
  already open sees a card in the bottom-right corner within about five
  minutes (or as soon as they come back to the tab), with **Refresh now** and
  **Later** (hides it for half an hour). Each build writes a `version.json`
  that the open page compares with its own.
- **Delete archived assets forever.** Under Archived, tick assets (or open
  one) and choose **Delete forever**. An Admin or System Admin only; anyone
  else is told to ask one of them. The asset goes with its photos, documents
  and history, and its AIN can be used again. An asset that still has work
  orders, schedules, inspections, defects, risks, compliance records, devices
  or assets fitted under it stays archived, and the screen says why. Each
  deletion is in the audit log with the AIN and name.
- **Import can correct a register, not only add to it.** Three additions to
  Assets, Import:
  - an **old_ain** column renames an asset already in the register to the
    row's AIN (an old tag that another row still uses stays with that row);
  - **Update these assets** (a tick box) updates assets already in the
    register with the file's values; blank cells leave a value as it is, and
    a cell reading [clear] empties that field;
  - **Number the repeats for me** gives rows that repeat an AIN the next free
    number of that run, after anything in the register, and offers the file
    with the new numbers to download.
  Updating or renaming needs permission to edit assets.
- **Signs a page was captured, in Usage.** Usage now notes when someone
  presses Print Screen (seen on Windows only, and not always), prints a page
  or saves it as PDF, or copies text (its length only, never the text). A new
  "Signs a page was captured" section and a Captures column show who and
  where; the activity list can be filtered to each. A screenshot taken with
  the computer's or phone's own tools is not seen by the browser, so this is
  not a complete record. Migration 0040.
- **New versions show on a normal refresh.** The server tells browsers to
  check the app's main page on every load, so after a deploy people no longer
  need a hard refresh.
- **Take away.** A System Admin can now take away what a person's role
  normally gives, for example make someone an Admin without Usage or the Audit
  Log. In Users & Roles, Access (or when inviting), under "Take away". Only
  what that role gives is offered; a System Admin cannot be restricted, and
  only a System Admin can change this. It applies from the person's next
  request, not their next sign-in: every request now reads the person's
  current access. Migration 0039.
- **System Admins hidden from Admins.** Anyone who is not a System Admin no
  longer sees System Admin accounts in Users & Roles, in Usage, or in the
  assignee, operator and approver pickers, and is not offered the System
  Admin role.
- **Delete or restore ticked assets.** With assets ticked in the register, a
  System Admin or Admin can delete them in one press, after a confirmation.
  They move to Archived, where ticking them offers Restore. Each is audited.
- **Asset panel uses the full height.** The panel that opens beside the
  register now runs from the top bar to the bottom of the window, not only
  beside the table.
- **Invite sent, with a tick.** Inviting a user now ends with the animated
  tick and "Invite sent". The set-password link is shown only when the
  email could not be sent.
- **Faster first load.** nginx now sends the app's code compressed (the main
  script goes from about 900 KB to about 250 KB) and lets browsers keep built
  files for a year. On a slow server link the sign-in page had stayed blank
  for up to a minute.
- **Import creates the names a file needs, for anyone who can import.** The
  import could already create missing locations, sites and categories, but
  only for System Admin, Admin and Manager; everyone else was told to ask an
  administrator. Now anyone who may import sees the missing names listed with
  a tick box, "Create these for me, then import". Each one is audited against
  the person who imported. People limited to certain sites still cannot.
- **Follow one person's activity.** Admin, Usage, Activity is one list of what
  people did, newest first: pages opened, searches, buttons pressed and errors
  shown, together with what they changed and their sign-ins from the audit
  log. Pick anyone in the organisation, search by name, filter by type, page,
  text and a range of days, see the last 500, and export everything that
  matches (up to 5,000) as CSV. Usage is now for the System Admin and Admin
  roles only, even if someone else was granted user management.
- **Usage.** Admin, Usage shows how the app is used: people active each day,
  pages opened and the average time on each, pages nobody opened, what people
  search for, the buttons pressed most, the errors people were shown and
  where, and each person's activity step by step. Recorded per named person,
  kept for 90 days, and separate from the audit log. The sign-in page says
  that activity is recorded. Migration 0038.
- **Crawlers and automated tools are kept out.** Every crawler is asked not to
  index, archive or train on the app (`robots.txt`, `X-Robots-Tag`, meta tag).
  AI crawlers, site copiers and scripted browsers are refused by nginx and by
  the API; a browser driven by a script gets a notice instead of the app on a
  live instance. One person is limited to 600 requests in five minutes
  (`RATE_LIMIT_PER_USER`). See docs/DEPLOYMENT.md, "Keeping crawlers and
  automated tools out".
- **The licence notice no longer covers the top bar.** It sits above the
  search box, the bell and the menu, and the page starts below it, on phones
  too.
- **The setup wizard can be finished.** A site or category that already
  existed stopped the last step with "That name is already in use" and every
  retry failed the same way; after a run that did succeed, the dashboard sent
  the owner back to the wizard. Existing names are now accepted and the app
  is told setup is done before leaving.
- **Email log.** Admin, Email Log lists every email the server has sent for
  the organisation (invitations, password resets, alerts, test emails) with
  its status: Sent, Delivered, Opened, Delayed, Bounced, Not sent, Marked as
  spam or Failed, and the reason when it did not arrive. Any email can be sent
  again; an invitation or password reset gets a new link. Delivery statuses
  beyond Sent need SendGrid's signed Event Webhook
  (`SENDGRID_WEBHOOK_PUBLIC_KEY`), or Resend (`RESEND_API_KEY` and
  `RESEND_WEBHOOK_SECRET`). Migration 0037.
- **Pending invitations show their email's status** on Users & Roles, with a
  Resend invite button. Resending makes the earlier link stop working.
- **The import tells you what to fix.** Rows that were held back are grouped
  by what to do about them (repeated asset tag, date not understood, site not
  set up, and so on) with their row numbers, and can be downloaded as a file
  to correct and upload again. Uploading again never doubles an asset.
- **A green tick in the middle of the screen** confirms an upload, a
  submission or something being created. Routine edits keep the corner note.
- **Assets without maintenance dates are marked.** The asset list counts them,
  can show only them, and each carries a "Dates missing" badge and an "Add
  dates" button, so an import without dates can be completed afterwards.
- **Whoever a task or inspection is assigned to can complete it**, including
  an Officer. Reassigning and rescheduling still need the wider permission.
- **Every alert is emailed** unless the person switches that kind off,
  including work order status changes and comments. Migration 0034.
- **An Admin can edit organisation details and currency** (was the System
  Admin only).
- **The audit log records sign-ins.** Signed in, failed sign-in, signed out,
  password changed or reset, and invitation accepted are entries. Every entry
  stores the IP address and browser; clicking one shows who, when, what
  changed, the address, browser, operating system and device. Migration 0035.
- **Adding a user sends real instructions.** The invitation email names the
  organisation and the role and lists the steps; someone who already has an
  account is told they were added.
- **Maintenance schedules can be seen and edited.** Maintenance has a Tasks /
  Schedules switch; a schedule can be edited, paused and resumed. They used to
  vanish from view once their first task existed.
- **Inspection checklists are managed in the app** under Inspections,
  Checklists: create, edit, deactivate, delete. A deleted checklist's name can
  be used again (migration 0036).
- **Every notification has a tag, a preference and a way to open its record**,
  including approvals, escalations and low stock; a defect notice opens the
  defect.
- **"Forgot password" says so when the server cannot send email**, instead of
  claiming a link was sent.
- **A forced password change is enforced by the server.** Until the new
  password is set, the account can do nothing else.
- **The two NGML evaluation accounts are disabled** (migration 0034), unless
  they are an organisation's only System Admins.

- **Import an asset register straight from Excel.** The Assets page takes an
  .xlsx or .csv as the client keeps it: their own column names (`asset_tag`,
  `category_code`, `plant_code`), dates as 01/10/2008 or 1 Oct 2008, "Not
  Operational" for a status. It previews first (how many will be created,
  which rows are skipped and why, nothing written), offers to create the
  locations, sites and categories the file names that the register does not
  have yet, and only then imports. A tag used twice in one file is reported
  against the row that used it first. Maintenance dates are optional.
- **Alerts go out by email as well as in the app.** Work assigned to you,
  maintenance and inspections due or overdue, and licences expiring are
  emailed by default with a link to the item; each person can turn any of them
  off under Notifications, Preferences, where there is also "Send me a test
  email". Needs the SMTP relay; without one the page says so and alerts stay
  in the app. Migration 0032.
- **Inspections can repeat.** Give an inspection a frequency and completing it
  schedules the next one for the same inspector. Inspectors are reminded the
  day before and told when one is overdue.
- **A new maintenance schedule produces its first task at once** when that
  task is already due, instead of waiting for the 06:00 run, and says so.
- **Fixes found preparing for NGML's testing.** Changing your password no
  longer signs you out within the hour. An office behind one internet address
  is no longer locked out after ten people sign in (only failed attempts
  count). Sign-in tokens are kept out of the server logs. The bell count no
  longer drifts when a notice is marked read twice. "Complete" on an
  inspection and "Mark done" on a maintenance task are shown only to roles
  that may use them. Links from the map, the scanner and analytics open the
  asset. A maintenance notice opens on its task. Organisation and currency
  settings are editable by the owner only, which is what the server always
  enforced. A second category, or a second site under the same location, with
  a name already in use is refused.

- **Phone and tablet pass over the whole app.** Every route was measured at
  390px, 820px and 1024px; nothing overflows its viewport at any of them now.
  What was wrong and is fixed:
  - Four detail panels (approvals, defects, spare parts, risk) were a fixed
    380px that never became an overlay, so on a 390px phone the list beside
    them was ten pixels wide. They use the shared panel class now.
  - The panel class declared its desktop width *after* the media blocks that
    turn it into an overlay, so those blocks lost the cascade and even a phone
    got a 360px panel pinned to one side. Re-asserted at the end of the sheet.
  - Nothing covered 768–1024px: a portrait iPad or Galaxy Tab got the desktop
    shell — 220px of sidebar plus a 380px panel — leaving a table about 200px
    wide. A tablet tier now puts the sidebar behind the hamburger up to 900px,
    caps the panel to 320px in landscape, and keeps the tables scrolling.
  - Page headers, tab strips and filter rows wrap or scroll instead of running
    off the edge (asset state filters, maintenance tabs, the calendar's month
    nav).
  - On a touch device, buttons, pills, tabs and inputs take a minimum height —
    24px controls are fine with a mouse and not with a thumb.
  - The map is built for it: drag to pan, pinch to zoom, and a bare scroll
    still scrolls the page rather than zooming the map out from under you.

- **An asset map, and the scanner, are now reachable.** Both existed and
  neither was in the sidebar — the scanner especially, which is the one a
  technician standing at the plant actually wants. Asset Map and Scan Tag now
  sit under Assets. The map filters by location, site, category, condition,
  criticality and outstanding work, searches by AIN or name, and colours its
  pins by condition, health score, criticality or open work, with a legend
  built from the same table that colours the pins.

- **A real basemap, when the browser can reach one.** Positions were drawn on
  a bare grid. They now sit on map tiles — configurable per instance
  (`VITE_MAP_TILE_URL`, `VITE_MAP_TILES=off`), defaulting to OpenStreetMap. A
  failed tile is not an error: the tiles are dropped, a graticule is drawn
  instead, and the assets keep their true positions, so an instance on a plant
  network with no route out still gets a usable map. Drag to pan, pinch or
  +/− to zoom; a bare scroll still scrolls the page.

- **Every asset can be placed.** An asset with no coordinates of its own falls
  back to its site's, marked as such — almost nobody geotags every valve, and
  a map showing only the few with their own fix maps the survey effort rather
  than the plant.

- **The asset detail panel ends with where the thing is**, and a scanned tag
  shows the same pin — the answer to "where is the next one" while standing at
  this one.

- **A depreciation schedule shows its workings.** Opening one gave a 400px
  panel with year, charge and closing. It now opens a full view: the basis it
  was set up from (cost, salvage, depreciable amount, method and rate, life,
  start, who created it), the book value curve over the whole life — which is
  what makes a front-loaded method legible at a glance — and an amortisation
  table carrying opening, charge, accumulated and closing for every period,
  with the current year marked and each period's posted state.

- **The work-order board moves work.** Cards on Board view were display-only —
  a board whose whole point is moving a job between columns. They now drag
  between columns, performing the same transition the detail panel's status
  control does, gated on the same `wo:transition` capability. While a card is
  in the air only the columns it may legally move to accept it and the rest
  dim, so the board shows the transition rules rather than letting you drop
  somewhere the API would refuse. The move is optimistic and rolls back with
  the reason if the API declines — closing a job whose parts are not in stock,
  most often. Dragging is mouse-only; on a touch device the status control in
  the detail panel is still the way.

- **"Generate Tasks" says what it did.** It swallowed every outcome —
  `catch { /* ignore */ }` — so a run that generated nothing (the usual case:
  every active schedule already has a task open, or is not due within seven
  days) looked exactly like a failure, and an actual failure looked like
  nothing at all. It now reports the count, the reason there was nothing to
  do, or the error.

- **A risk matrix cell opens in the side panel.** Picking a cell listed its
  risks in a strip underneath the grid, which pushed the grid up the page and
  read as a different kind of thing from the register's detail panel — same
  content, so it now uses the same panel. A cell holding one risk (the usual
  case) opens that risk directly; a cell holding several lists them, with a
  way back to the list from a risk.

- **The QR label is on the asset itself.** Registry → Labels prints a batch,
  which is no help when you have one asset open and want to scan it, or need
  to replace one worn-off sticker. The detail panel now carries the asset's
  own code with a Print label button beside it. (`AssetQrCode` had been
  written for exactly this and was never mounted anywhere.)

- **A camera scan says what it found.** On a hit the scanner closes the camera
  — correct, since leaving it running re-fires on the same code every frame —
  but it said nothing, so the preview appeared to crash a second after opening
  while the answer landed in a card further down the page. It now confirms the
  scan and puts the result above the camera, which is also the right order for
  arriving from a phone's camera app: the answer first, the ways to ask again
  below it. A frame that reports itself ready before it has dimensions is
  skipped rather than throwing inside the animation loop and leaving the
  camera on but no longer scanning, and Enter in the tag field is handled
  explicitly so a phone keyboard's Go key always submits.

- **The audit log can be filtered.** Admin → Audit Log gained actor, activity,
  entity-type, entity-name and date-range filters, all applied server-side so
  the count and the pager describe the filtered set rather than the whole log.
  The dropdowns are built from `GET /audit-log/facets` — the values the log
  actually contains — so no filter is offered that can only return nothing.
  The end of a date range includes the whole of that day; a plain
  `created_at <= date` would have silently dropped everything after midnight.

- **Access chip groups have "Select all / Clear".** Narrowing someone's access
  meant unticking locations, sites or permissions one chip at a time, which was
  tedious enough to be skipped. "Select all" for sites deliberately skips sites
  already granted through a selected location, so it doesn't leave a redundant
  grant behind once that location is deselected.

- Plain-English labels for the actions and capabilities added since 1.1.0 —
  defects, risk, approvals, spare parts, depreciation, documents and
  escalations were reaching admins as raw strings (`defect.create`,
  `parts:adjust`) in both the audit log and the access editor.

- **Email delivery is honest about itself.** `sendMail` now reports whether the
  message was actually delivered and swallows a relay failure instead of
  rolling back the invite that produced it, so the invite modal no longer
  claims "SMTP isn't configured in dev" on an instance that had just emailed
  the invite. Added `SMTP_SECURE` (defaults to on for port 465, which is what
  a hosted relay like Resend or SendGrid expects) and a section in
  `docs/DEPLOYMENT.md` covering the three ways to configure mail.

- Two NGML evaluation logins (Paul O., Hayatu S.) added as migration `0019`,
  so they are created by the same `migrate.mjs` run a deploy already performs.
  Migration `0020` then promotes both to `owner`, so the evaluation covers org
  settings, user management and licence/billing rather than only the
  operational surface. Tenant-app role only — neither is a `platform_admin`.
  Disable them when the evaluation is over: `update public.users set status =
  'disabled' where email in ('paul.o@ngml.com', 'hayatu.s@ngml.com');`

- Note for anyone adding a migration: the VPS deploy applies migrations one
  deploy late (see the appendix in `docs/DEPLOYMENT.md`), so a migration needs
  a follow-up commit on `main` before it reaches the database.

## [1.1.0] — 2026-08-02

Derived health and book value, actionable notifications, assignment
attribution, and a readable audit log. Adds four migrations (0015–0018), two
nightly jobs, and an org-wide depreciation policy under Admin → Configuration.

### Owner-review follow-ups (August 2026)

- Assignments now record and show **who did the assigning**. Work orders kept
  the assigner only as an unlabelled byline in the activity feed, under a line
  reading "Assigned to Jane Doe." — easy to misread as Jane's own entry. PM
  tasks recorded it nowhere at all (no activity table, and the assignee-change
  path never wrote an audit entry), and inspections only as a generic
  `inspection.update` with no `before`. All three now carry `assigned_by` /
  `assigned_at`, surfaced on the work-order detail, in the PM task and
  inspection lists, and in the reassign dialog. Existing work orders are
  backfilled from their activity history.
- The assignment notification says who assigned it. `wo_assigned` previously
  used the activity body as its text, which meant the recipient was told
  "Assigned to <their own name>" — redundant, and it spent the only free text
  field on something they already knew. Notifications also gained `actor_id`;
  `notify_users()` had always received the actor and discarded it after a
  self-exclusion check.
- Fixed: the "work order closed" notification identified the assigner by taking
  the most recent assignment activity row — but unassigning writes one of those
  too, so if A assigned and B later unassigned, B was notified as the assigner.
  It now reads the column.
- The **audit log is readable**. Entries rendered a raw action string, a raw
  entity type, and `entity_id.slice(0, 8)` — the first eight hex characters of
  a UUID, not even a complete one, so it could not be pasted into a lookup.
  Rows now carry a human label written with the row (`WO-2026-0002 — Pump seal
  replacement`), and the action renders in plain English ("Changed work order
  status"). Existing rows are backfilled.
  - The label is a **snapshot**, not a lookup: an audit log is a historical
    record, and asset categories are hard-deleted, so a read-time join loses
    the name at exactly the moment the delete entry becomes interesting.
  - Two resolution traps handled: `membership` rows store a `users.id` for
    invites but a `memberships.id` for everything else, and `maintenance_event`
    has no name column at all (its label is synthesised from the asset).
  - The per-asset activity timeline uses the same labels, so system events read
    like the human ones they sit beside instead of as grey monospace.
  - Also: the audit list had no ordering tiebreaker, so rows written in one
    transaction could shuffle between pages; the timestamp showed no year or
    seconds; and the fifth column rendered `ip`, which no tenant code path has
    ever populated.

- Asset health is no longer something anyone types. It has always been derived
  — a linear decay from 100% at the last maintenance date to 0% at the next —
  but the asset form still offered an "Initial health %" field, the CSV import
  still accepted a `health_score` column, and the API still honoured both, so a
  typed value survived only until the next nightly run. The field, the column
  and the API parameter are gone, and the request is now rejected outright
  rather than silently ignored. To make that safe, the per-row half of the
  decay is callable on its own (`recompute_asset_health_for`), so a newly
  registered asset has a correct score in the same request instead of null
  until 01:00, and moving either maintenance date recalculates immediately.
  The CSV import goes through the same path, which incidentally fixes imported
  low-health assets never raising an inspection or an auto-drafted work order.
- Depreciation. `assets.nbv_cents` was read by the asset panel and the asset
  register report and written by nothing but the seed script — every book value
  the product ever showed was fiction. Book value and accumulated depreciation
  are now computed from purchase value, in-service date and an admin-chosen
  org-wide policy (straight-line or declining balance, with useful life and
  residual value), overridable per asset, configured in Admin → Configuration.
  Recomputed nightly, on any asset write that moves an input, and across the
  whole register the moment the policy changes. An asset with no purchase value
  or no start date reports no book value rather than zero. `purchase_date` and
  `install_date` were promoted from untyped `specs` JSON keys to real date
  columns, backfilled in place.
- Notifications are actionable. Every notification has always carried
  `(entity_type, entity_id)`; nothing turned that into a route, so a
  notification was a dead end. Clicking one now opens the work order,
  inspection, task, asset or licence it is about, from both the list and the
  detail pane. The list item was also rebuilt from four stacked full-width
  strips into two lines — title and time on one, kind and body on the next —
  and the "Dismiss" button, which had no click handler at all, is now a working
  "Mark as unread".
- Notification coverage gaps closed: `inspection_due`, `maintenance_due` and
  `pm_overdue` inserted rows directly and so ignored the per-user preferences
  the UI offered; all three now go through the preference-aware helpers.
  `maintenance_due` fired before the auto-work-order dedupe check and could
  announce a work order that was never drafted. Work-order comments now also
  reach whoever raised the order, and work-order attachments now notify at all.
  `pm_due` had a preferences toggle and no producer anywhere in the codebase —
  it now has one; `system` had neither and its toggle is removed.
- The Maintenance page's subtitle promised "preventive maintenance, inspections
  & compliance" and delivered one of the three: its Inspections tab was a
  "Phase 3 — coming soon" panel and its Compliance tab rendered seven hardcoded
  fake licences with a dead "Renew" button, both while real Inspections and
  Compliance pages existed and worked. The two features are extracted into
  shared panels mounted by both the standalone pages and these tabs, so there
  is one implementation, live data, and tab badges computed from real counts
  instead of a literal `7`.
- "Maintenance" is gone from the status picker when adding an asset. It is an
  operational state the system derives: a work order moving to in progress puts
  its asset under maintenance and closing the last one takes it back out,
  recorded in the asset's activity timeline. The asset registry's filter row
  also stopped mixing two axes — operational state and health-derived severity
  are now separate, labelled controls, and the legacy attention/critical values
  only appear while rows still carry them.
- Work orders in the asset detail panel now show who they are assigned to and
  when they were raised, and clicking one opens that work order instead of
  dumping you on an unfiltered list. Raising a work order from an asset can
  assign it at creation, which only the Work Orders page could do before.
- Security: `POST`/`PATCH`/`DELETE /devices` had no capability check at all —
  any active member, including read-only viewer and auditor roles, could
  create, edit and delete devices. Now gated on `asset:update`.
- Per-user granted capabilities were ignored almost everywhere in the UI.
  `can()` takes an `extraCaps` argument that only two pages passed, so an
  admin could grant a capability in Admin → Access settings, the API would
  honour it, and the button would still never appear. Every call site passes it
  now. Three capability gates also named the wrong capability outright: "Add
  Licence" checked `wo:create` instead of `compliance:create` (hiding it from
  the HSE officer role that owns compliance), and "Schedule PM" and "Generate
  Tasks" checked `wo:create` instead of `pm:create`.
- The topbar search box was decorative — no state, no handler, no results. It
  now searches assets by AIN/name and work orders by ref/title. PM schedules
  can be archived (the function was imported and never called). Asset value is
  labelled and rendered in naira everywhere, matching the reports and work
  orders rather than contradicting them with a dollar sign.

## [1.0.0] — 2026-07-23

### Owner-review follow-ups (July 2026)

- Auto-generated work orders now land in a real `draft` status with an
  explicit Approve/Dismiss step (previously they arrived as `new`,
  indistinguishable from human-created WOs).
- The 30% maintenance/auto-WO health threshold is now org-configurable
  (Admin → Configuration), alongside the existing inspection threshold; the
  UI enforces maintenance < inspection. Defaults unchanged (30/50).
- Work orders are now editable and assignable from the UI (title,
  description, type, priority, SLA, cost + assignee picker for `wo:assign`
  holders, on both create and edit) — the PATCH endpoint existed but had no
  UI.
- Last/next maintenance dates are now required when creating an asset (form,
  API, and CSV import) so every asset participates in the daily health-decay
  job instead of silently sitting at its initial health forever.
- Role→capability RBAC map extracted to a shared workspace package
  (`@assetcore/rbac`) consumed by both the app and the API — removes the
  hand-mirrored copies that had already drifted (the Admin UI offered only a
  subset of the capabilities the API accepted).
- PM tasks/schedules and inspections can now be assigned/reassigned from the
  UI (Maintenance and Inspections pages) — the `assignee_id`/`inspector_id`
  columns and API support existed since day one, but nothing let a user set
  them.
- Assigning a work order, PM task, or inspection now notifies the assignee
  (`wo_assigned`, `pm_assigned`, `inspection_assigned`); completing one, or
  uploading its report, now notifies the assigner/creator and supervisors
  (`work_completed`, `report_uploaded`) — previously nothing generated a
  notification for any of this, and `wo_assigned` was a dead stub referenced
  only in the notification-preferences UI.
- "Assigned to me" filters on the Work Orders, Maintenance, and Inspections
  lists, plus a "My Open Work" dashboard card, so it's visible at a glance
  who is handling what.

First licensed on-prem release. Supersedes the pre-1.0 Supabase-based SaaS
prototype entirely — nothing before this line was ever deployed to a client.

- Plain PostgreSQL 16 + custom `apps/api` (Node/Express/TypeScript) + nginx,
  replacing the Supabase stack (GoTrue/PostgREST/Realtime/Storage/Kong).
  We own auth (argon2id + JWT + refresh-cookie rotation); RLS kept as
  defense-in-depth against a non-owner `assetcore_app` DB role.
- Login-only front door, no self-serve signup — this is a licensed,
  client-hosted product, not a SaaS.
- Provisioning (`scripts/provision.mjs`) and soft licence enforcement
  (expiry banners, never a hard lock).
- Real tenant user management (invite/role/disable), replacing a static
  mock table.
- Backoffice (`apps/admin`) repositioned as AssetCore's internal
  client-instance console, not a multi-tenant SaaS control panel.
- Live dashboard alerts (overdue PM, expiring licences, critical work
  orders, offline devices), real report generation (XLSX/CSV via exceljs),
  and file uploads (asset photos, work order attachments, compliance
  documents) — replacing the remaining UI stubs and simulated data.
- Docker Compose deployment packaging (`deploy/`), operational runbooks
  (`docs/`), and a release tarball builder (`scripts/package.mjs`).
