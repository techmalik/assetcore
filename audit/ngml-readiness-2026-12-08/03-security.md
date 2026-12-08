# 03 - Security, access and accounts (NGML UAT readiness, 2026-12-08)

Read-only source audit. No code was changed, no server or test was run.
Every finding is marked **source-confirmed** (read in the code) or **risk**
(depends on how the hosted instance is configured, which the repo cannot show).
Severity is calibrated to what an NGML tester or an outside attacker can reach
on a hosted single-org instance.

Parked items (MFA, SSO) are not raised.

## Working notes (appended as the audit ran)

### A. Credentials in the repo

- **S-01 CRITICAL, source-confirmed.** `db/migrations/0019_ngml_evaluation_accounts.sql:25-33`
  inserts `paul.o@ngml.com` and `hayatu.s@ngml.com` as active users with
  argon2 hashes and `must_change_password = false`; the comment at `:17-18`
  states the shared password in clear. `0020_ngml_evaluation_accounts_owner.sql:16-21`
  promotes both to `owner` (the only `*` role). `scripts/migrate.mjs:38-59`
  applies every migration on every deploy, so any instance built from this
  repo (the UAT host included) gets two System Admin logins whose password is
  written in the repository and in every release tarball. `on conflict do nothing`
  means a changed password survives, but nothing forces the change.
- **S-10 MEDIUM, risk.** `db/migrations/0001_baseline.sql:1025` creates the
  DB role `assetcore_app` with password `assetcore_app`; `deploy/.env.deploy.example:15`
  ships that as the default `DATABASE_URL`. Rotation is a manual runbook step
  (`docs/DEPLOYMENT.md:88-99`). Postgres is not published by
  `deploy/docker-compose.yml:8-21` (no `ports:`), so reach is the docker
  network only. Verify on the host.
- `deploy/deploy.sh` is called by `.github/workflows/deploy.yml:23` but is not
  in the repo (`/opt/assetcore/deploy/deploy.sh` on the VPS) - could not audit
  what it runs (in particular whether it ever runs `scripts/seed-dev.mjs`,
  which creates `Password123!` accounts: `scripts/seed-dev.mjs:12-14,47-48`).
- Sound: `JWT_SECRET` and `POSTGRES_PASSWORD` have no default and compose
  refuses to start without them (`deploy/docker-compose.yml:13,35`;
  `apps/api/src/config.ts:9` min 16 chars). `.gitignore` excludes `.env*` and
  `deploy/instance.config.json`. `scripts/provision.mjs:40-58` generates random
  temp passwords with `must_change_password = true`.

- Detail on S-01: what the two accounts become depends on when 0019 ran.
  If an org already existed (an instance that was migrated after it was
  provisioned or seeded, i.e. the existing hosted one), 0019:35-42 gave them a
  membership and 0020 made them owners. On a brand-new instance migrations run
  before `scripts/provision.mjs` creates the org, so the two users exist with
  no membership (`docs/uat/round-1-results.md:83,238` records exactly that:
  the login works and lands on a no-organisation page). In that state the
  first admin who "invites" either address hits
  `apps/api/src/routes/orgMembers.ts:109-116` (existing user, no membership:
  attach, **no invite link, password untouched**), so the account goes live
  at the chosen role still on the published password. The password is also
  printed in `docs/uat/round-1-results.md:83,238` and `round-2-results.md:242`.
- **S-02 HIGH, risk.** `scripts/seed-dev.mjs:12-14,47-48` creates an owner
  (`a.okeke@ngml.example`), a platform superadmin (`admin@assetcore.io`) and
  one user per role (`<role>@ngml.example`), all with `Password123!`. The
  script has no `NODE_ENV` guard (only a console banner, `:25-27`) and is baked
  into the API image (`apps/api/Dockerfile:17`). `docs/uat/round-1-results.md:76`
  and `round-2-results.md:234` show the UAT rounds ran against a database
  seeded this way. If the hosted NGML instance is that database, every role
  and the platform console have a known password. Check on the host:
  `select email from users where email like '%@ngml.example' or email = 'admin@assetcore.io';`

### B. Route gate sweep

Mounting: `apps/api/src/routes/index.ts:44-46` mounts `/auth`, `/admin` and
`/health` + `/version` before the tenant gate; `:53` applies
`requireAuth, requireOrg, requireActiveMembership` to everything after.
`/admin` runs `requireAuth + requirePlatformAdmin` (`routes/admin/index.ts:20`)
then a `requirePlatformCap` per route; only `/admin/me` (`admin/me.ts:10`,
checks the table itself) and `/admin/version` (`admin/version.ts:9`, behind
the platform-admin gate) carry no cap.

Every tenant write route carries `requireCap` except the ones listed below.
`apps/api/test/routeGates.test.ts:49-79` asserts the same list, so a new
ungated route fails CI. Spot-checked the prior audit's C1 (sites, locations,
categories writes): now `org:manage` (`sites.ts:49,88,126,157,176`,
`locations.ts:54,70,85`, `categories.ts:25,42,61`). Fixed.

Tenant endpoints with **no capability gate** (any active member):

| Endpoint | File:line | Hole? |
|---|---|---|
| GET /sites, /locations, /locations/mine, /categories | sites.ts:22, locations.ts:14,35, categories.ts:18 | No. Reference data every role needs for pickers. |
| GET /org, GET /org/users | org.ts:20,33 | No, but /org/users gives every member (viewer included) the name and email of every active member regardless of site scope. LOW. |
| PATCH /org | org.ts:62 | No. RLS `org_update` is owner-only (`0001_baseline.sql:889-891`); non-owners get 403. But see U-01: the UI offers it to admin and manager. |
| GET /profile, PATCH /profile | profile.ts:14,29 | No. Self only, `full_name`/`phone` only. |
| notifications (7 routes) | notifications.ts:12-67 | No. Every query is `user_id = current_user_id()`. |
| GET /dashboard/stats, /alerts, /recent-work-orders | dashboard.ts:8,168,237 | No (RLS-scoped). Note stats sums `purchase_value_cents` for every role (`dashboard.ts:33,112,145`), including roles without `depreciation:read`. LOW. |
| GET /analytics/calendar | analytics.ts:236 | No. WO/PM/inspection reads that every role already holds. |
| GET /devices, GET /devices/:id/readings | devices.ts:46,113 | Minor. `telemetry_readings` RLS is org-only (`0001_baseline.sql:974`), so a site-scoped member can read readings for a device at another site by id. LOW (no ingest path exists yet). |
| GET /integrations | integrations.ts:13 | No. `config` is blanked unless `integration:manage` (`:17-18`). |
| GET /licence | licence.ts:10 | Yes, small: returns `annual_fee_cents`, `contract_ref` and the vendor's free-text `notes` to every member (S-12). |
| GET /exports, GET /exports/:dataset | exports.ts:22,45 | No. Per-dataset `hasCap` at `:25,48`. |
| POST /assets/:id/activity | assets/core.ts:237 | By design ("any active member"), but it means viewer and auditor, sold as read-only, can write to an asset's timeline (S-16). |
| GET /files/* | files.ts:212 | No. Default-deny by bucket and an RLS-scoped "a row you can see references this path" check (`:193-230`). |

Oddities inside gated routes (not holes, listed for the matrix):
`DELETE /work-orders/:id` is `wo:update` (`workOrders/core.ts:328`), so an
officer can archive any work order in scope; `DELETE /assets/:id` and restore
are `asset:update` (`assets/core.ts:388,403`), so a supervisor can archive
assets but not create them; `DELETE /pm-schedules/:id` is `pm:update`
(`pmSchedules.ts:91`); inspection templates are written with
`inspection:update` (`inspections.ts:294,319,337`).

### C. Role matrix (from `packages/rbac/index.js:61-136`)

| Role | Can write | Cannot |
|---|---|---|
| owner (System Admin) | Everything (`*`) | - |
| admin | Manager set + invite/disable users, approval matrix, escalation rules, compliance create/update, inspections create/update | Integrations, depreciation posting; cannot touch or create owners (`orgMembers.ts:102,173,218,258,290`) |
| managing_director / executive_director | Approvals (create, decide); read all incl. audit log | Any operational write |
| manager | Assets create/update/import, WOs (all), PM schedules create/update, complete maintenance, parts, defects, risks, approvals decide, locations/sites/categories/config (`org:manage`) | Inspections create/update, compliance writes, users |
| supervisor | Asset update (not create), WOs (all), PM update, complete maintenance, inspections create/update, stock adjust, defects, approvals decide | Asset create/import, PM schedule create, risks, compliance, depreciation read, audit log |
| officer | WO update/transition, inspection create, defect create, approval create | WO create, inspection update, reports/export pages |
| hse_officer | Inspections create/update, compliance create/update, defects, risks, approvals decide | WO writes, assets, PM |
| auditor | Nothing (read all + audit log) | - |
| viewer | Nothing (read all, no audit log) | - |

Asked specifically:

- **Import assets** (`asset:create`, `assets/core.ts:296`): owner, admin, manager.
- **Create locations / sites / categories** (`org:manage`): owner, admin, manager.
- **Create PM schedules** (`pm:create`, `pmSchedules.ts:49`, `pmTasks.ts:209`): owner, admin, manager.
- **Create / schedule inspections** (`inspection:create`, `inspections.ts:93`):
  owner, admin, supervisor, officer, hse_officer. **Not manager.**
- **Invite users** (`user:manage`, `orgMembers.ts:20`): owner, admin. Admin cannot grant owner.
- Any of the operational caps can also be granted per user (`GRANTABLE_CAPS`, `packages/rbac/index.js:168-179`).

UI vs API. The sidebar and route guard share one table
(`apps/app/src/routes.js:15-52`, used by `Sidebar.jsx:100` and `App.jsx:137`)
and the capability map is the same module on both sides
(`apps/app/src/lib/rbac.js:6-14`), so page-level drift is gone. Remaining
mismatches:

- **U-01 MEDIUM, source-confirmed.** Settings > Organisation and the Currency
  card enable their fields and Save for `org:manage`
  (`apps/app/src/pages/Settings.jsx:213,341`) and call `PATCH /org`
  (`Settings.jsx:241,354`, `lib/db/org.js:9-10`). The API lets only the owner
  role through (RLS `0001_baseline.sql:889-891`, surfaced as 403 at
  `routes/org.ts:94`). An admin or manager edits the org name or currency and
  gets "forbidden". Same class as prior-audit H7, which was fixed only for the
  Configuration tab (`routes/org.ts:112`).
- **U-02 MEDIUM, source-confirmed.** The Inspections list shows a "Complete"
  action to every role with no capability check
  (`apps/app/src/components/InspectionsPanel.jsx:546-548`); completing calls
  `PATCH /inspections/:id` (`InspectionsPanel.jsx:206`), gated
  `inspection:update` (`routes/inspections.ts:149`). Officer (who can schedule
  an inspection but holds no `inspection:update`), manager, directors, auditor
  and viewer all get a 403 after filling the form. The officer role card says
  it "logs inspections" (`packages/rbac/index.js:236`).
- **U-03 LOW, source-confirmed.** Manager, described as running operations,
  cannot schedule inspections (no `inspection:create` in `MANAGER_CAPS`,
  `packages/rbac/index.js:61-74`) while supervisor and officer can. Confirm
  this is intended before NGML's managers ask.
- **U-04 LOW.** Export page is hidden without `report:read`
  (`routes.js:36`), but the API serves each dataset on its own read cap
  (`exports.ts:48`), so an officer can pull the asset, WO, PM, inspection and
  defect registers by URL. Harmless (they can read the same rows on screen).
- No inspection-template management UI exists; the API routes do
  (`inspections.ts:294-337`). Not a security issue.

### D. Accounts lifecycle

- **Invite** (`orgMembers.ts:97-159`): new user gets a random password hash,
  `must_change_password = true`, a 7-day single-use invite token
  (`auth/tokens.ts:6-10`); the link is returned to the admin as well as mailed.
  Sound. Seat count from the licence is not checked.
- **Set password / reset** (`auth/routes.ts:161-182`): single-use hashed
  token, one transaction, all refresh tokens revoked. Sound. Older unused
  reset tokens for the same user stay valid until they expire (LOW).
- **S-03 HIGH, source-confirmed.** Login limiter is 10 requests per 15 minutes
  **per IP, counting successful sign-ins** (`auth/routes.ts:39`; no
  `skipSuccessfulRequests`). NGML staff testing from one office sit behind one
  public IP: the 11th sign-in (or sign-out/sign-in) in a quarter hour gets
  `429 too_many_attempts` for everyone at that site. Forgot-password is 5 per
  15 minutes per IP (`:40`). And **risk**: `app.set('trust proxy', 1)`
  (`app.ts:22`) is right for nginx alone; if the host sits behind Cloudflare
  or a load balancer, `req.ip` becomes that proxy's address and the bucket is
  shared far more widely.
- **S-04 MEDIUM, source-confirmed.** No per-account lockout or back-off exists
  (`auth/routes.ts:55-84`); the per-IP limiter is the only brake, so guesses
  spread across addresses are unlimited. With S-01/S-02 passwords in play
  this matters more. (MFA is parked; lockout is not MFA.)
- **Password policy**: minimum 8 characters, nothing else, on reset and change
  (`auth/routes.ts:159,184`); a new password may equal the old or temporary
  one. LOW.
- **S-08 MEDIUM, source-confirmed.** Forced password change is client-side
  only. `must_change_password` is returned by login and `/auth/me`
  (`auth/routes.ts:79,127`) and acted on in `apps/app/src/App.jsx:102-133`;
  no middleware checks it, so a token obtained with a temporary password can
  call every API route its role allows.
- **S-06 MEDIUM, source-confirmed (behaviour) / risk (whether SMTP is set).**
  With no `SMTP_HOST` in production, `sendMail` logs a warning and returns
  `delivered: false` (`auth/mailer.ts:25-32`). Admin invite and admin reset
  still work because the link is returned and shown
  (`orgMembers.ts:158,300`, `UsersTab.jsx:116-122,269-270`). Self-service
  **forgot password silently does nothing**: it answers 200 and discards the
  result (`auth/routes.ts:147-156`), so the user waits for an email that never
  comes. `deploy/.env.deploy.example:28-29` still says the API prints emails
  to the container log; it no longer does in production. Default sender is
  `no-reply@assetcore.local` (`config.ts:26`), which real relays reject.
- **S-07 MEDIUM, source-confirmed.** Admin reset-password returns the live
  reset link in the response even when the email was delivered
  (`orgMembers.ts:281-301`). An admin (not owner) can therefore set the
  password of any non-owner, including a Managing Director or another admin,
  and sign in as them: enough to approve their own request, which the
  approval inbox otherwise blocks (`approvals/read.ts:24-26`). It is audited
  (`user.reset_password`) and the victim notices, but the takeover works.
- **Disable member** (`orgMembers.ts:249-279`): sets `memberships.status`
  only. Writes are refused on the next request
  (`requireActiveMembership.ts:20-39`); **reads, exports and file downloads
  keep working until the access token expires, up to 60 minutes**
  (`requireActiveMembership.ts:21`, `requireAuth.ts:4-7`). Documented
  trade-off; LOW-MEDIUM. After that the refresh yields a token with no org
  (`auth/membership.ts:19-27`) and every tenant route 403s. Refresh tokens are
  not revoked on disable (harmless for the same reason).
- **Last-owner protection**: sound. Demote and disable both lock the active
  owner rows first (`orgMembers.ts:45-51,170-177,255-265`), self-disable is
  refused (`:262`), covered by `apps/api/test/lastOwner.test.ts`. The platform
  console routes skip it (`admin/users.ts:31-59`), platform staff only.
- **Refresh tokens**: 30 days, hashed at rest, rotated on every use, httpOnly,
  Secure in production, SameSite=Lax, path `/api/auth`
  (`auth/routes.ts:16-23,86-105`, `auth/tokens.ts`). A replayed (already used)
  token is refused but does not revoke the rest of that user's sessions. LOW.
- **Access token** lives in `localStorage` (`apps/app/src/lib/apiClient.js:5-16`,
  same in `apps/admin`), see S-09.

### E. Tenant scoping, IDOR, files, exports

- All tenant queries run on the RLS pool via `withOrgContext`
  (`db.ts:47-69`); the owner pool is confined to auth, `/admin`, member
  management, `PATCH /org/settings`, the escalation run and cron
  (grep of `ownerPool|withOwnerTx`). Each of those passes the caller's own
  `org_id` from the token. No ID-taking tenant route was found that reads or
  writes another org's row. Instances are single-org, so the live boundary is
  site scope (section F).
- **Files** (`files.ts:212-239`): org directory from the token, `..` refused,
  unknown bucket = 404, and a row visible under the caller's RLS scope must
  reference the exact path. Text files are forced to download. Sound.
- **Uploads** (`files.ts:16-178`): 25 MB cap (nginx 30 MB,
  `deploy/nginx/nginx.conf:1`), magic-byte sniffing, filename sanitised,
  capability checked before the file is written. ZIP and OLE containers are
  accepted, so macro-enabled Office files pass; acceptable, note only.
- **S-13 LOW-MEDIUM, source-confirmed.** `multer` is pinned at `^1.4.5-lts.1`
  (`apps/api/package.json:30`, installed 1.4.5-lts.2). The 1.x line has
  published denial-of-service advisories fixed only in 2.x; upload routes are
  authenticated and capability-gated, which limits who can try. The prior
  audit's C5 is therefore only partly fixed (nodemailer and node-cron were
  bumped), and CI still has no `npm audit` step (`.github/workflows/check.yml`).
- **CSV formula injection**: handled. Text cells starting with `= + - @ tab CR`
  get a leading apostrophe (`reportBuilders.ts:150-156`); XLSX cells are
  written as typed string values, never formulas (`:104-127`). Every export is
  audited (`exports.ts:73-79`). Sound.
- **S-14 MEDIUM (functional), source-confirmed.** Asset import posts all rows
  as one JSON body (`apps/app/src/lib/db/assets.js:27-29`,
  `assets/core.ts:296-305`, cap 1000 rows) but `express.json()` is mounted
  with its default 100 KB limit (`app.ts:29`). A register of a few hundred
  rows exceeds that and fails with `413 payload_too_large` before the handler
  runs. Not a security hole; it will break NGML's first real import.

### F. Site / location scope

Enforced, contrary to `README.md:40` ("column exists, not checked", stale).
`requireActiveMembership.ts:37-38` and `auth/routes.ts:42-47` resolve
`site_scope` + `location_scope` into `site_ids`
(`auth/membership.ts:42-57`; empty scope denies), `db.ts:54-59` sets
`app.site_ids`, and RLS reads it through `current_site_ids()`
(`0004_locations_rbac.sql:71-77`).

Scoped by RLS: assets, work_orders, inspections, pm_schedules, pm_tasks,
compliance_licences, devices (`0004:84-125`), compliance_audits
(`0005:57`, `0006:17-23`), maintenance_events (`0008:48-51`, `0009:10-12`).
Writes use the live scope; reads use the token's copy, up to 60 minutes old.

- **S-05 MEDIUM, source-confirmed.** Tables added later are org-scoped only:
  defects and inspection templates (`0023:411-414`), risk_assessments and
  audit findings (`0024:244-247`), approvals (`0001:966-968`, never altered),
  depreciation schedules/entries, spare parts, stock, WO parts/tasks
  (`0022:528-546`), asset_transfers (`0027:84-87`), asset_activity
  (`0002:38-41`), telemetry (`0001:974`), audit_log (`0001:925`). The routes
  do not add a site predicate (`defects.ts:71-126`, `risks.ts:77-`,
  `approvals/read.ts:11-`). A member restricted to one site therefore sees
  every site's defects, risks, approvals and depreciation in lists, stats and
  exports (the joined asset shows as blank, the defect/risk text does not).
  If NGML tests "user limited to Site A", this is where it visibly fails.

### G. Headers, CSRF, CORS, proxy, logs

- CORS is off in production (`app.ts:25-27`); the SPA is same-origin behind
  nginx. API auth is a bearer header, so API calls are not CSRF-able; the only
  cookie is the refresh cookie, SameSite=Lax and path-scoped. Sound.
- `helmet()` covers API responses only (`app.ts:24`).
- **S-09 MEDIUM, source-confirmed.** nginx serves both SPAs with no security
  headers at all: no `Content-Security-Policy`, `X-Frame-Options` /
  `frame-ancestors`, `Strict-Transport-Security`, `X-Content-Type-Options` or
  `Referrer-Policy` (`deploy/nginx/nginx.conf:16-44`). With the access token
  in `localStorage` (`apiClient.js:5-16`), any script injection reads it, and
  the app can be framed. Reset and invite tokens travel in the page URL
  (`/reset-password?token=`, `auth/routes.ts:149`, `orgMembers.ts:150`) and so
  land in the nginx access log.
- **S-11 MEDIUM, risk.** The platform console is served at `/admin/` on the
  same public host (`nginx.conf:31-34`) with no allow-list;
  `docs/SECURITY.md` says restricting it is left to the network. Its
  superadmin (`deploy/instance.config.json.example` staff entry,
  `provision.mjs:110-122`) can reset any tenant user's password and have the
  link sent to any address typed in the request body
  (`admin/users.ts:63-78`). `nginx.conf:5,18,20-21` also hardcodes
  `myassetcore.com`; a UAT host on another name needs the file edited.
- **S-15 MEDIUM, source-confirmed.** Request logging has no redaction:
  `pinoHttp({ logger })` (`app.ts:30`) with the default serializers and a
  logger with no `redact` (`logger.ts:16`) writes every request's
  `Authorization: Bearer ...` and `Cookie: ac_refresh=...` headers, and the
  `Set-Cookie` of each refresh, to `/data/logs/api.*.log`. Anyone who can
  read that volume or a backup of it holds live 30-day sessions.
- `GET /api/health` is public and returns the raw database error text when
  the DB is down (`routes/system.ts:15`); `GET /api/version` is public and
  returns the build and latest migration filename (`:19-21`). LOW.
- The API container runs as root (no `USER` in `apps/api/Dockerfile`). LOW.
- `PATCH /org/settings` (`org.ts:112-148`) replaces the whole settings object
  for any `org:manage` holder, including the org-wide depreciation policy,
  which revalues every asset, while posting depreciation is owner-only. The
  Configuration tab exposes this on purpose (`ConfigTab.jsx:24-64`); it is
  audited. Design note, LOW.

## Checked and found sound

- Route gates on every write; CI test enforces the allow-list.
- Admin cannot escalate to owner, touch an owner, or reset an owner's password.
- Per-user grants limited to operational caps; `audit:read` excluded from `*:read`.
- Last-owner protection with row locks.
- Token storage (hashed, single-use, expiring), argon2id, refresh rotation, cookie flags.
- Email enumeration: forgot-password always answers 200; login gives one error for unknown user and wrong password.
- File download scoping and path handling; upload size and content checks.
- CSV/XLSX formula injection; exports audited and scoped by RLS.
- RLS on every table; API connects as a non-owner role; `SET LOCAL` per transaction.
- JWT secret and Postgres password have no defaults in the production compose file; Postgres port not published.
- CORS off in production, no CSRF surface on the API, `trust proxy` correct for the shipped nginx.
- Prior audit C1, C2, C3, C4, H7 (Configuration tab), H8 (for writes) confirmed fixed in source.
