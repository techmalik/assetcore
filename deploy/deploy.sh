#!/usr/bin/env bash
# Deploys origin/main on our hosted VPS (myassetcore.com). Run by
# .github/workflows/deploy.yml over SSH as the `deploy` user, or by hand:
#   bash /opt/assetcore/deploy/deploy.sh
#
# Unlike a client install (docs/DEPLOYMENT.md, which ships a pre-built
# tarball), this box has internet access, so it builds from the checkout.
#
# Order matters: the api image bakes in db/migrations, so the images are
# rebuilt BEFORE migrating. Migrating first would apply the previous image's
# migration set and leave this commit's migrations for the next deploy.
#
# Needs, outside git: deploy/.env.deploy (secrets) and, for TLS,
# /etc/letsencrypt/live/myassetcore.com (certbot, webroot /var/www/certbot).
set -euo pipefail

cd "$(dirname "$0")/.."

git fetch --quiet origin main
git reset --hard --quiet origin/main
echo "Deploying $(git log -1 --format='%h %s')"

# Branding is baked into the SPA bundles at build time, so export the
# VITE_INSTANCE_* values from .env.deploy before building.
set -a
# shellcheck disable=SC1091
. <(grep -E '^VITE_[A-Z_]+=' deploy/.env.deploy || true)
set +a

npm ci --no-audit --no-fund --loglevel=error
npm run build:api
npm run build:app
npm run build:admin

compose() { docker compose -f deploy/docker-compose.yml --env-file deploy/.env.deploy "$@"; }

compose build
compose up -d --wait postgres
# -T and </dev/null: `run` otherwise reads this script's stdin when it is
# piped in (ssh ... bash -s), and every line after it silently never runs.
compose run --rm -T api node /repo/scripts/migrate.mjs </dev/null
compose up -d --remove-orphans
docker image prune -f >/dev/null

echo "Deployed $(git rev-parse --short HEAD)"
