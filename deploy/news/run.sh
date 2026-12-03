#!/usr/bin/env bash
# The daily news job. Run it once a day (TrueNAS cron: 30 6 * * * /mnt/.../deploy/news/run.sh).
# Starts the language server, writes the day's drafts, publishes them, stops the server.
# The log is appended to $VUURTOREN_NEWS_WORK/news.log. Exits non-zero when a step fails.
set -euo pipefail

DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# NEWS_ENV: another settings file than the .env beside this script (for tests).
ENV_FILE=${NEWS_ENV:-$DIR/.env}
set -a
# shellcheck disable=SC1091
. "$ENV_FILE"
set +a
: "${VUURTOREN_NEWS_WORK:?set VUURTOREN_NEWS_WORK in .env}"
: "${VUURTOREN_DATA_FOLDER:?set VUURTOREN_DATA_FOLDER in .env}"
mkdir -p "$VUURTOREN_NEWS_WORK" "$VUURTOREN_DATA_FOLDER"
exec >>"$VUURTOREN_NEWS_WORK/news.log" 2>&1

export NEWS_DATE=${NEWS_DATE:-$(date +%F)}
compose() { docker compose -f "$DIR/compose.yml" --env-file "$ENV_FILE" "$@"; }
echo "== news $NEWS_DATE: start $(date -Is)"
status=0
compose up -d nlp &&
  compose run --rm writer &&
  compose run --rm build || status=$?
compose stop nlp || true
echo "== news $NEWS_DATE: end $(date -Is), exit $status"
exit "$status"
