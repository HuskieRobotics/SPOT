#!/usr/bin/env bash
# Back up SPOT's database into /srv/spot/backups (#449, ST-15; README.md beside this file,
# "8. Backups"). The timer runs it every 15 minutes (systemd/spot-backup.timer); run it by hand to
# take one now:
#
#   /srv/spot/current/deploy/aws/backup.sh
#
# It reads MONGODB_URI from SPOT's secrets, as SPOT does, and keeps every backup from the last day
# and the newest of each of the last 30 days. The demo's database is not backed up: everything in
# it is made up.
set -euo pipefail

SPOT="${SPOT_HOME:-/srv/spot}"
cd "$SPOT/current"
# The database is SPOT's, from its secrets: never one a terminal exported for something else
# (#463), which Node would otherwise prefer to the file's.
unset MONGODB_URI
# Node reads the secrets file itself, as pm2's settings have it do for SPOT (ecosystem.config.cjs).
exec node --env-file="$SPOT/shared/spot.env" node_modules/tsx/dist/cli.mjs \
  scripts/backup.ts "$SPOT/backups" --rotate
