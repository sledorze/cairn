#!/usr/bin/env bash
# Issue #187: refuses a PR that changes package.json's `version` while the version it
# replaces was never published to npm.
#
# Why: `changeset publish` publishes whatever version package.json says NOW. If the
# release run for version X fails (expired NPM_TOKEN, a renamed action input...) and a
# later "Version Packages" PR bumps package.json past X, X can never be published —
# its CHANGELOG section ships forever describing a version `npm install` can't get.
# Happened to 0.12.0 (#182's input rename) and again to 0.15.0 (expired token); the
# AGENTS.md rule "check `npm view` before considering the merge done" was not enough
# on its own, so this makes the bump PR itself un-mergeable until X is out.
#
# Runs in CI's `changeset-check` job (a required check), so it gates the bot's
# "Version Packages" PR like any other. Fails CLOSED: if npm can't be asked (network,
# registry outage), the bump waits — a delayed release is recoverable, a skipped
# version is not.
#
# Usage: check-published-before-bump.sh <base-ref>
# `NPM` overrides the npm binary (tests use a stub).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

BASE_REF="${1:?usage: check-published-before-bump.sh <base-ref>}"
NPM="${NPM:-npm}"

field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s)[process.argv[1]]??"")))' "$1"; }

if ! BASE_JSON="$(git show "$BASE_REF:package.json" 2>/dev/null)"; then
  echo "check-published-before-bump: no package.json at $BASE_REF — skipping."
  exit 0
fi
BASE_VERSION="$(printf '%s' "$BASE_JSON" | field version)"
HEAD_VERSION="$(field version <package.json)"
NAME="$(field name <package.json)"

if [ "$BASE_VERSION" = "$HEAD_VERSION" ]; then
  echo "check-published-before-bump: version unchanged ($HEAD_VERSION) — skipping."
  exit 0
fi

if [ "$(printf '%s' "$BASE_JSON" | field private)" = "true" ]; then
  echo "check-published-before-bump: $NAME is private — skipping."
  exit 0
fi

# `npm view <pkg>@<missing version> version` exits 1 with E404 on current npm, but has
# exited 0 with empty output on older ones — so compare the output, not just the code.
if PUBLISHED="$("$NPM" view "$NAME@$BASE_VERSION" version 2>&1)" && [ "$PUBLISHED" = "$BASE_VERSION" ]; then
  echo "check-published-before-bump: $NAME@$BASE_VERSION is on npm; bump to $HEAD_VERSION OK."
  exit 0
fi

echo "check-published-before-bump: this PR bumps $NAME from $BASE_VERSION to $HEAD_VERSION,"
echo "but $NAME@$BASE_VERSION is not on npm (or npm could not be reached):"
printf '%s\n' "$PUBLISHED" | sed 's/^/  /'
echo
echo "Merging this would make $BASE_VERSION permanently unpublishable (\`changeset publish\`"
echo "only ever publishes the version package.json currently says). Publish $BASE_VERSION"
echo "first: fix the cause (e.g. renew NPM_TOKEN), re-run the Release workflow run that"
echo "failed for it (\`gh run rerun <id>\` — a re-run uses that run's original commit), then"
echo "re-run this check."
exit 1
