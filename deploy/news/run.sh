#!/usr/bin/env bash
# The daily news job. Run it once a day (TrueNAS cron: 30 6 * * * /mnt/.../stacks/vuurtoren-news/run.sh).
# Pulls the job's images, starts the language server, writes the day's news texts and story,
# publishes them, stops the server.
# The log is appended to $VUURTOREN_NEWS_WORK/news.log. Exits non-zero when a step fails.
set -euo pipefail

DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# NEWS_ENV: another settings file than the .env beside this script (for tests).
ENV_FILE=${NEWS_ENV:-$DIR/.env}
set -a
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a
: "${VUURTOREN_NEWS_WORK:?set VUURTOREN_NEWS_WORK in .env}"
: "${VUURTOREN_DATA_FOLDER:?set VUURTOREN_DATA_FOLDER in .env}"
mkdir -p "$VUURTOREN_NEWS_WORK"
exec >>"$VUURTOREN_NEWS_WORK/news.log" 2>&1

# One run at a time.
exec 9>"$VUURTOREN_NEWS_WORK/.lock"
flock -n 9 || {
  echo "already running"
  exit 0
}
# The data host's folder must be there: a new empty folder would publish where nobody reads.
[[ -d "$VUURTOREN_DATA_FOLDER" ]] || {
  echo "the data folder $VUURTOREN_DATA_FOLDER does not exist" >&2
  exit 1
}

export NEWS_DATE=${NEWS_DATE:-$(date +%F)}
compose() { docker compose -f "$DIR/compose.yml" --env-file "$ENV_FILE" "$@"; }

# On a fresh data volume the packs download after the server answers: wait until the
# dictionary and the translation model are in and no pack is being installed.
wait_for_packs() {
  local limit=${NEWS_PACKS_WAIT:-1200} waited=0
  until compose exec -T nlp python -c "
import json, sys, urllib.request as u
h = json.load(u.urlopen('http://127.0.0.1:8000/health', timeout=4))
sys.exit(0 if h['data']['dictionary'] and h['data']['translation'] and not h['packs']['busy'] else 1)
" >/dev/null 2>&1; do
    if ((waited >= limit)); then
      echo "the language data is not ready after ${limit}s" >&2
      return 1
    fi
    sleep 10
    waited=$((waited + 10))
  done
  echo "language data ready after ${waited}s"
}

echo "== news $NEWS_DATE: start $(date -Is)"
# New images from a release. An image that does not pull is logged, and the job runs on the one
# it has.
compose pull --quiet --ignore-pull-failures || echo "pull failed, running with the images on hand"
status=0
# The services have scale 0 in compose.yml, so nlp needs its scale here.
compose up -d --scale nlp=1 nlp &&
  wait_for_packs &&
  # --no-deps: with scale 0, a run that starts its dependencies would remove the running nlp.
  compose run --rm --no-deps writer &&
  compose run --rm build || status=$?
compose stop nlp || true
echo "== news $NEWS_DATE: end $(date -Is), exit $status"
exit "$status"
