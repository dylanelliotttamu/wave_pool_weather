#!/usr/bin/env bash
set -euo pipefail

# Deploys a branch of this repo into a checkout on the server and refreshes
# forecast data. With no settings it deploys production: origin/dev into
# /var/www/html. Staging runs the same script with other settings, e.g.
#
#   auto_deploy_dev.sh --repo-dir /var/www/staging --branch staging \
#     --log-file /var/log/wavepool-staging-deploy.log \
#     --lock-file /tmp/wavepool-staging-deploy.lock
#
# Each setting can come from an env var or a flag (the flag wins):
#   REPO_DIR                  --repo-dir         checkout to update
#   BRANCH                    --branch           branch to fast-forward to
#   LOG_FILE                  --log-file         deploy log
#   LOCK_FILE                 --lock-file        flock file that stops overlapping runs
#   WAVE_POOL_BASE_OUTPUT_DIR --base-output-dir  where pull_api_data.py writes its DB
#                                                and data/ (default: REPO_DIR)
# --print-config prints the resolved settings and exits without deploying.

PROD_REPO_DIR="/var/www/html"
PROD_BRANCH="dev"

REPO_DIR="${REPO_DIR:-$PROD_REPO_DIR}"
BRANCH="${BRANCH:-$PROD_BRANCH}"
LOG_FILE="${LOG_FILE:-/var/log/wavepool-auto-deploy.log}"
LOCK_FILE="${LOCK_FILE:-/tmp/wavepool-auto-deploy.lock}"
BASE_OUTPUT_DIR="${WAVE_POOL_BASE_OUTPUT_DIR:-}"
PRINT_CONFIG=0

usage() {
  sed -n '4,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo-dir) REPO_DIR="${2:?--repo-dir needs a value}"; shift 2 ;;
    --branch) BRANCH="${2:?--branch needs a value}"; shift 2 ;;
    --log-file) LOG_FILE="${2:?--log-file needs a value}"; shift 2 ;;
    --lock-file) LOCK_FILE="${2:?--lock-file needs a value}"; shift 2 ;;
    --base-output-dir) BASE_OUTPUT_DIR="${2:?--base-output-dir needs a value}"; shift 2 ;;
    --print-config) PRINT_CONFIG=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

# pull_api_data.py writes into the checkout being deployed unless told otherwise,
# so a staging checkout gets its own SQLite DB and data/ by default.
BASE_OUTPUT_DIR="${BASE_OUTPUT_DIR:-$REPO_DIR}"
export WAVE_POOL_BASE_OUTPUT_DIR="$BASE_OUTPUT_DIR"

# Only production may write production data.
if [ "$REPO_DIR" != "$PROD_REPO_DIR" ] && [ "${BASE_OUTPUT_DIR%/}" = "$PROD_REPO_DIR" ]; then
  echo "Refusing to deploy $REPO_DIR with output into the production directory $PROD_REPO_DIR." >&2
  exit 2
fi

if [ "$PRINT_CONFIG" -eq 1 ]; then
  echo "REPO_DIR=$REPO_DIR"
  echo "BRANCH=$BRANCH"
  echo "LOG_FILE=$LOG_FILE"
  echo "LOCK_FILE=$LOCK_FILE"
  echo "WAVE_POOL_BASE_OUTPUT_DIR=$WAVE_POOL_BASE_OUTPUT_DIR"
  exit 0
fi

mkdir -p "$(dirname "$LOG_FILE")"

# Prevent overlapping runs from cron.
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "$(date -Iseconds) [INFO] Deploy already running; exiting." >> "$LOG_FILE"
  exit 0
fi

cd "$REPO_DIR"

echo "$(date -Iseconds) [INFO] Checking for updates on $BRANCH in $REPO_DIR" >> "$LOG_FILE"

git fetch origin "$BRANCH" >> "$LOG_FILE" 2>&1

local_sha="$(git rev-parse HEAD)"
remote_sha="$(git rev-parse "origin/$BRANCH")"

if [ "$local_sha" = "$remote_sha" ]; then
  echo "$(date -Iseconds) [INFO] No new commits." >> "$LOG_FILE"

  # Backfill deploy marker when absent so the frontend info box can render.
  if [ ! -s "$REPO_DIR/data/last_deploy.txt" ]; then
    mkdir -p "$REPO_DIR/data"
    commit_ts="$(git show -s --format=%cI HEAD 2>/dev/null || true)"
    if [ -n "$commit_ts" ]; then
      echo "$commit_ts" > "$REPO_DIR/data/last_deploy.txt"
    else
      echo "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$REPO_DIR/data/last_deploy.txt"
    fi
    echo "$(date -Iseconds) [INFO] Backfilled last_deploy.txt on no-update run." >> "$LOG_FILE"
  fi

  exit 0
fi

stashed=0
if ! git diff --quiet || ! git diff --cached --quiet || [ -n "$(git ls-files --others --exclude-standard)" ]; then
  git stash push -u -m "auto-deploy-$(date +%F-%T)" >> "$LOG_FILE" 2>&1
  stashed=1
fi

git pull --ff-only origin "$BRANCH" >> "$LOG_FILE" 2>&1

echo "$(date -Iseconds) [INFO] Updated to $(git rev-parse --short HEAD)" >> "$LOG_FILE"

# Record deploy timestamp for the frontend info box.
mkdir -p "$REPO_DIR/data"
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$REPO_DIR/data/last_deploy.txt"
echo "$(date -Iseconds) [INFO] Wrote last_deploy.txt" >> "$LOG_FILE"

# If you run a service, uncomment and set the correct unit.
# systemctl restart wavepool.service >> "$LOG_FILE" 2>&1

if [ "$stashed" -eq 1 ]; then
  if git stash pop >> "$LOG_FILE" 2>&1; then
    echo "$(date -Iseconds) [INFO] Restored stashed local changes." >> "$LOG_FILE"
  else
    echo "$(date -Iseconds) [WARN] Could not auto-pop stash; leaving stash for manual review." >> "$LOG_FILE"
  fi
fi

# Regenerate forecast outputs after deploy so stale stashed files do not persist.
if [ -f "scripts/pull_api_data.py" ]; then
  if python3 scripts/pull_api_data.py >> "$LOG_FILE" 2>&1; then
    echo "$(date -Iseconds) [INFO] Forecast data refreshed successfully." >> "$LOG_FILE"
  else
    echo "$(date -Iseconds) [ERROR] Forecast refresh failed (scripts/pull_api_data.py)." >> "$LOG_FILE"
    exit 1
  fi
else
  echo "$(date -Iseconds) [WARN] Forecast script not found at scripts/pull_api_data.py; skipping refresh." >> "$LOG_FILE"
fi
