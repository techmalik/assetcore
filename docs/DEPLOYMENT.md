# Deployment runbook

AssetCore is licensed and deployed on the client's own infrastructure — this
is the runbook for standing up a fresh instance. It assumes AssetCore staff
or the client's ICT team, with root/sudo on the target host, are following it.

## Prerequisites

- **A Linux host with Docker Engine + the Docker Compose plugin.** A VM is
  fine. Confirm this early with the client's ICT team — some default to
  Windows Server, which this stack does not target.
- DNS name(s) for the instance (e.g. `assetcore.client.example`).
- TLS certificates for that name, or a reverse proxy / load balancer in front
  that terminates TLS (see `deploy/nginx/nginx.conf` for both options).
- An SMTP relay for password-reset and invite emails and for emailed alerts (host, port, credentials).
  Without one, the API prints those emails to its container logs instead —
  acceptable for a first commissioning, not for steady-state production. See
  *Email delivery (SMTP)* below for the options, including hosted services.
- A **staging instance recommended**: a second Compose project on the same
  host (different `HTTP_PORT`, different Postgres volume) where updates are
  applied and smoke-tested before production. This is the safe update path
  the maintenance contract depends on — see `docs/UPGRADE.md`.

## 1. Unpack the release

Extract the release tarball (`assetcore-vX.Y.Z.tar.gz`, built by `npm run
package` — see its own section below) to a directory on the host, e.g.
`/opt/assetcore`. It contains:

```
apps/app/dist/, apps/admin/dist/  # pre-built SPA bundles, already branded
apps/api/dist/, apps/api/Dockerfile
node_modules/                     # vendored so nothing needs the npm registry
db/migrations/
deploy/                           # compose file, nginx config + Dockerfile, .env.deploy.example
docs/
scripts/{migrate,provision,support-bundle}.mjs
package.json / package-lock.json
```

Both Dockerfiles (`apps/api/Dockerfile`, `deploy/nginx/Dockerfile`) only
*copy* these pre-built artifacts — `docker compose ... up -d --build` does
not run `npm install` or `npm run build` inside the container, so this whole
runbook works on a host with no internet access. Per-client branding
(`VITE_INSTANCE_*`) is already baked into the SPA bundles from when the
tarball was built; rebranding means rebuilding and re-shipping the tarball,
not editing anything on the client's box.

`cd` into that directory for every command below.

## 2. Configure the instance

```
cp deploy/.env.deploy.example deploy/.env.deploy
```

Fill in `deploy/.env.deploy`: generate `POSTGRES_PASSWORD` and `JWT_SECRET`
with `openssl rand -hex 32`, set `APP_ORIGIN` to the public URL, set
`VITE_INSTANCE_*` for branding (baked in at build time), set SMTP if
available. Leave `DATABASE_URL`/`DATABASE_URL_OWNER` as-is for now — the app
role's password is rotated in step 5.

```
cp deploy/instance.config.json.example deploy/instance.config.json
```

Fill in the client org name, owner account, and our staff/platform-admin
accounts — see the comments in the file.

## 3. Bring up Postgres

```
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.deploy up -d postgres
```

Wait for it to report healthy: `docker compose -f deploy/docker-compose.yml ps`.

## 4. Run migrations

```
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.deploy \
  run --rm api node /repo/scripts/migrate.mjs
```

This builds the `api` image (first run only) and applies `db/migrations/*.sql`
against `DATABASE_URL_OWNER`, recording each in `schema_migrations`.

## 5. Rotate the app role password

`0001_baseline.sql` creates `assetcore_app` with a fixed placeholder password
(`assetcore_app`) — fine for local dev, not for a client's server. Rotate it
now, before starting the API:

```
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.deploy exec postgres \
  psql -U postgres -d assetcore -c "ALTER ROLE assetcore_app WITH PASSWORD 'PASTE_A_GENERATED_PASSWORD_HERE';"
```

Update `DATABASE_URL` in `deploy/.env.deploy` to use that same password.

## 6. Provision the client org

```
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.deploy \
  run --rm -v "$(pwd)/deploy/instance.config.json:/repo/deploy/instance.config.json:ro" \
  api node /repo/scripts/provision.mjs
```

Creates the org, the owner account (prints a one-time temp password — record
it and hand it to the client's designated owner), our staff/platform-admin
accounts, and the `licence_info` row. Idempotent — re-running with an
unchanged config touches nothing, so it's safe to re-run after editing
`instance.config.json`.

## 7. Start the API and web tier

```
docker compose -f deploy/docker-compose.yml --env-file deploy/.env.deploy up -d --build
```

This (re)builds the `api` and `nginx` images (the latter bundles both SPAs,
branded per `VITE_INSTANCE_*`) and starts all three services.

## 8. Smoke test

- `curl -s http://<host>/api/health` → `{"ok":true,...}`
- Browse to `https://<host>/` → login page, sign in as the owner with the
  temp password from step 6 → forced password change → onboarding wizard
  (Welcome → Sites → Categories) → dashboard.
- Browse to `https://<host>/admin/` → our internal console, reachable and
  showing this client's instance (VPN/allowlist this path at the network
  layer — see `docs/SECURITY.md`).
- Confirm the licence card on Settings matches `instance.config.json`.

That's a working instance. For day-2 operations (backups, monitoring, user
admin, licence renewal), see `docs/OPERATIONS.md`. For applying a later
release, see `docs/UPGRADE.md`.

## Email delivery (SMTP)

AssetCore sends three sign-in emails (the invite, the admin-triggered password
reset, and the self-service "forgot password") and an email copy of alerts
(work assigned, maintenance and inspections due or overdue, licences expiring;
each user can switch kinds off under Notifications, Preferences). All go
through one nodemailer SMTP transport (`apps/api/src/auth/mailer.ts`); alert
emails are sent by a job that runs every minute and retries a failed send
three times. Links in every email are built from `APP_ORIGIN`, so that must be
the address users open in their browser. To confirm delivery after setting the
relay, sign in and use Notifications, Preferences, "Send me a test email". There is
no provider SDK, so anything that speaks SMTP works, configured entirely in
`deploy/.env.deploy`:

```
SMTP_HOST=smtp.example.com
SMTP_PORT=587           # 587 = STARTTLS, 465 = implicit TLS, 25 = unauthenticated relay
SMTP_SECURE=            # leave blank: follows the port (465 → on)
SMTP_USER=
SMTP_PASS=
SMTP_FROM=AssetCore <no-reply@client.example>
```

## Usage recording

Admin, Usage shows how people use the instance: pages opened and for how long,
searches, buttons pressed and error messages shown, per named person. The
browser reports these in batches (`POST /api/usage`), they are stored in
`usage_events` (migration 0038), and a nightly job deletes anything older than
90 days. Only the System Admin and Admin roles can read it, even if someone
else was granted user management. Admin, Usage, Activity lists it step by
step together with the audit log's changes and sign-ins, filtered by person,
type, page, text and dates, with a CSV export. Form contents are never
recorded; search text is. The sign-in page tells people their activity is
recorded: tell the client's staff as well, and check whether the client's own
policy needs their consent.

## Keeping crawlers and automated tools out

AssetCore is a private application, and each instance is set up to turn away
tools that try to index, copy or read it automatically:

- **Asked to stay out.** `/robots.txt` disallows everything, for every crawler
  and by name for the AI and data-collection ones. Every page and API answer
  carries `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet,
  noimageindex, noai, noimageai`, and the pages carry the same as a meta tag.
- **Refused.** nginx answers 403 to AI crawlers, site copiers, scripted
  browsers and bare HTTP libraries asking for pages (`deploy/nginx/nginx.conf`,
  the `$automated_client` map). The API refuses the crawlers and scripted
  browsers itself (`apps/api/src/middleware/automation.ts`) but not plain HTTP
  clients, which integrations and the mail service's delivery reports are.
- **Scripted browsers.** On a live instance the app shows a notice instead of
  loading in a browser that reports it is driven by a script
  (Selenium, Puppeteer, Playwright). Local development is not affected.
- **Slowed down.** One signed-in person may make `RATE_LIMIT_PER_USER`
  requests in five minutes (default 600; a page costs about ten). nginx also
  has a per-address flood guard set far higher, since an office shares one
  address.

What this does not do: someone given an account, using an ordinary browser,
can still read and screenshot what their role shows them. That is controlled
by who is invited, and the audit log records each sign-in with its address
and browser. A tool that lies about what it is passes the name checks; the
request limit still applies to it.

If a monitoring tool or an integration is refused, its user agent matches one
of the two lists: remove that name from the list rather than switching the
check off.

### Email log and delivery reports

Every email the server sends is kept in Admin, Email Log (migration 0037): who
it went to, its text, when, and its status. An admin with user management
rights can read it and send any email again. One-time links are never stored;
sending an invitation or a password reset again issues a new link. Pending
invitations also show their email's status on Admin, Users & Roles, with a
Resend invite button.

With any SMTP relay the log shows **Sent** (the relay accepted it) or
**Failed** (with the relay's reason). The later statuses, **Delivered**,
**Opened**, **Bounced**, **Delayed**, **Not sent** and **Marked as spam**, come
come from the mail service reporting back, which needs SendGrid or Resend and a
public HTTPS address.

**SendGrid** (through SMTP):

1. In SendGrid, verify a sender (Settings, Sender Authentication) and use that
   address in `SMTP_FROM`. SendGrid refuses mail from any other address.
2. Settings, Mail Settings, Event Webhook: Post URL
   `https://<this instance>/api/webhooks/sendgrid`; select Delivered, Opened,
   Bounced, Dropped, Deferred and Spam Reports; switch on Signed Event Webhook.
3. Copy the Verification Key into `SENDGRID_WEBHOOK_PUBLIC_KEY` and restart the
   API. Reports without a valid signature are refused, and with no key set all
   reports are refused.
4. Open tracking must be on (Settings, Tracking). Opens are counted by a small
   image, so a mail client that blocks images never shows as Opened.

**Resend** (through its API, not SMTP):

1. Verify a domain in Resend (Domains) and set `SMTP_FROM` to an address on
   it. Without a verified domain Resend only delivers to the account owner's
   own address.
2. Set `RESEND_API_KEY`. Email then goes through Resend's API and `SMTP_HOST`
   is ignored. The API is used because it returns the id that Resend's reports
   name; an email sent to Resend over SMTP cannot be matched to its reports.
3. In Resend, Webhooks, add `https://<this instance>/api/webhooks/resend` with
   the events sent, delivered, delivery_delayed, bounced, complained, opened,
   clicked, failed and suppressed. Copy its signing secret (`whsec_...`) into
   `RESEND_WEBHOOK_SECRET` and restart the API.
4. Open tracking is off by default in Resend: switch it on for the domain
   (Domains, the domain, Configuration, tracking) or nothing shows as Opened.

An instance on a private network cannot receive the reports; its log stops at
Sent. Other hosted relays (Postmark, Mailgun) send mail fine over SMTP but
their delivery reports are not read.

Three options, in the order we recommend them:

1. **The client's own relay** (Exchange, Postfix, their ISP's smarthost).
   The default for a licensed on-prem instance: mail leaves from a domain the
   client already owns, no third party sees their user list, and nothing new
   has to be procured. Ask their ICT team for host, port, and whether the
   instance's IP may relay unauthenticated (common internally, `SMTP_USER`
   and `SMTP_PASS` then stay blank).
2. **Microsoft 365 / Google Workspace**, if they have no relay but do have
   mailboxes. `smtp.office365.com:587` or `smtp.gmail.com:587` with a
   dedicated service account. Both need an app password or SMTP AUTH enabled
   on that account, and both throttle hard — fine for this volume.
3. **A hosted sending service** — Resend (`smtp.resend.com:465`, user
   `resend`, pass = API key) or SendGrid (`smtp.sendgrid.net:587`, user
   `apikey`, pass = API key). Both expose plain SMTP, so they need no code
   change, only these five variables. Use this when the client has no usable
   relay or their outbound mail keeps landing in spam. It does mean a third
   party handles their mail, and the instance needs outbound internet — check
   both against the client's policy before proposing it.

Whichever is chosen, publish SPF (and DKIM where the provider supports it) for
the `SMTP_FROM` domain, or password-reset mail will be filtered.

**Verify after configuring**: trigger a real send rather than trusting the
config. Admin → Users & Roles → invite a throwaway address. The confirmation
reads "Invite sent — we emailed the set-password link" when delivery
succeeded, and "Invite created — email delivery isn't available on this
instance" when it did not. The link is shown either way, so an admin can
always hand it over; `docker compose logs api` carries the SMTP error behind a
failure.

With no `SMTP_HOST` the API prints each message to its container logs and the
UI falls back to showing the link. That is a workable commissioning state and
an acceptable one for a small instance whose admin onboards everyone by hand —
it is not acceptable where users reset their own passwords, since the
self-service flow has nowhere to show a link.

## Appendix: our hosted VPS (myassetcore.com)

`.github/workflows/deploy.yml` SSHes into the VPS as `deploy` once the `check`
workflow passes on `main` (or on `workflow_dispatch`) and runs
`/opt/assetcore/deploy/deploy.sh`, which is `deploy/deploy.sh` in this repo.
It resets the checkout to `origin/main`, runs `npm ci` and the three builds,
rebuilds the images, migrates, then restarts the stack. Unlike a client
install it builds on the box, because the VPS has internet access.

Images are rebuilt **before** migrating: `db/` is baked into the `api` image,
so migrating first would apply the previous image's migrations and leave this
commit's for the next deploy (which is what the pre-2026-12 script did).

Setting up a new VPS (Ubuntu, 2 GB swap on a 1 vCPU box):

1. As root: install Docker, Node 20, git and certbot; open 22, 80 and 443 in
   `ufw`; create a `deploy` user in the `docker` group; create
   `/opt/assetcore` (owned by `deploy`) and `/var/www/certbot`.
2. As `deploy`: clone the repo into `/opt/assetcore`, then write
   `deploy/.env.deploy` and `deploy/instance.config.json` as in section 2
   above (`APP_ORIGIN=https://myassetcore.com`).
3. nginx will not start without a certificate. Until DNS points at the box,
   put a self-signed pair at `/etc/letsencrypt/live/myassetcore.com/`
   (`fullchain.pem`, `privkey.pem`).
4. Run `deploy/deploy.sh`, then rotate the `assetcore_app` password and
   provision (sections 5 and 6), then `docker compose ... up -d`.
5. Once the A records for `myassetcore.com` and `www` point at the box,
   delete the self-signed directory and issue the real certificate:
   `certbot certonly --webroot -w /var/www/certbot -d myassetcore.com -d www.myassetcore.com --deploy-hook "docker exec assetcore-nginx-1 nginx -s reload"`.
   certbot's timer renews it through the same webroot.
6. In GitHub, set the `VPS_HOST`, `VPS_USER` (`deploy`) and `VPS_SSH_KEY`
   secrets to the box and a key in `deploy`'s `authorized_keys`.
