#!/usr/bin/env sh
set -eu

# The release vulnerability gate, in one place (#373, ADR-0086 D3). `build-and-push.sh` runs it on
# every platform of every image digest before it signs anything, and CI's `image-scan` job runs it
# on each image built for linux/amd64 in a pull request, so the two cannot drift: a PR that would
# block the release fails first.
#
#   sh infra/release/trivy-gate.sh --platform <os/arch> <image reference>
#
# It fails on any HIGH or CRITICAL finding that has a fix (`--ignore-unfixed`): vulnerabilities in
# OS and language packages, and secrets. `.trivyignore.yaml` at the repository root holds the only
# exceptions, each with a statement of why it does not apply and an expiry after which it no longer
# suppresses anything. Adding one is a reviewed change to that file, never a flag here.
#
# Exit status: 0 passed, 3 a fixable HIGH or CRITICAL finding, 4 the vulnerability database could
# not be downloaded (nothing was scanned), any other the scan itself failed. Every status but 0 stops
# a release. The database is fetched first, with retries, because a runner that cannot reach the
# mirror for a moment is not a finding: the nightly of 2026-12-23 reported "a fixable HIGH or
# CRITICAL finding" in the gateway when trivy had only failed to download its database (#2592).
root="$(cd "$(dirname "$0")/../.." && pwd)"
platform=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --platform) platform="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ "$#" -eq 1 ] || { echo 'usage: trivy-gate.sh --platform <os/arch> <image reference>' >&2; exit 2; }
[ -n "$platform" ] || { echo '--platform is required' >&2; exit 2; }
case "$platform" in *[!a-z0-9/]*) echo 'platform contains unsafe characters' >&2; exit 2 ;; esac
command -v trivy >/dev/null 2>&1 || { echo 'trivy is required' >&2; exit 1; }

# TRIVY_DB_RETRY_DELAY only shortens the pause for this script's own tests.
delay="${TRIVY_DB_RETRY_DELAY:-15}"
case "$delay" in '' | *[!0-9]*) echo 'TRIVY_DB_RETRY_DELAY must be a whole number' >&2; exit 2 ;; esac
attempt=1
until trivy image --download-db-only --quiet; do
  if [ "$attempt" -ge 3 ]; then
    echo "trivy could not download its vulnerability database after $attempt attempts; nothing was scanned" >&2
    exit 4
  fi
  sleep "$((attempt * delay))"
  attempt="$((attempt + 1))"
done

exec trivy image \
  --platform "$platform" \
  --quiet \
  --skip-db-update \
  --exit-code 3 \
  --severity HIGH,CRITICAL \
  --ignore-unfixed \
  --ignorefile "$root/.trivyignore.yaml" \
  "$1"
