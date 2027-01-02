#!/usr/bin/env bash
# Starts or stops the Agent Store staging database, the one piece of staging that bills by the hour
# and has no scale to zero. `aw deploy` cannot refresh a stopped instance, so store-deploy.yml wakes it
# first and puts it back. Staging only: any other project is refused.
#
#   db-power.sh wake | sleep | state      (GCP_PROJECT names the project)
set -euo pipefail

instance=agent-store-pg
project="${GCP_PROJECT:?GCP_PROJECT is not set}"
case "$project" in
  *-staging) ;;
  *) echo "::error::$project is not a staging project; its database is never stopped or started here"; exit 1 ;;
esac

field() { gcloud sql instances describe "$instance" --project "$project" --format="value($1)"; }

# Cloud SQL accepts one operation at a time, and a start can outlast gcloud's own wait.
settle() {
  local pending
  pending="$(gcloud sql operations list --instance "$instance" --project "$project" --filter='status!=DONE' --format='value(name)')"
  for operation in $pending; do
    gcloud sql operations wait "$operation" --project "$project" --timeout=900 --quiet
  done
}

set_policy() {
  settle
  if [ "$(field settings.activationPolicy)" != "$1" ]; then
    gcloud sql instances patch "$instance" --project "$project" --activation-policy="$1" --async --quiet >/dev/null
    settle
  fi
  test "$(field settings.activationPolicy)" = "$1" || { echo "::error::$instance did not change to $1"; exit 1; }
}

case "${1:-}" in
  wake)
    set_policy ALWAYS
    test "$(field state)" = RUNNABLE || { echo "::error::$instance is not running after the start"; exit 1; }
    echo "$instance is awake"
    ;;
  sleep)
    set_policy NEVER
    echo "$instance is asleep"
    ;;
  state)
    if [ "$(field settings.activationPolicy)" = ALWAYS ]; then echo awake; else echo asleep; fi
    ;;
  *) echo "usage: db-power.sh wake|sleep|state" >&2; exit 2 ;;
esac
