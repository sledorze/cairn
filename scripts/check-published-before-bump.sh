#!/usr/bin/env bash
# Issue #187: refuses to bump package.json's `version` past a version that was never
# published to npm.
#
# Why: `changeset publish` publishes whatever version package.json says NOW. If the
# release run for version X fails (expired NPM_TOKEN, a renamed action input...) and a
# later "Version Packages" PR bumps package.json past X, X can never be published —
# its CHANGELOG section ships forever describing a version `npm install` can't get.
# Happened to 0.12.0 (#182's input rename) and again to 0.15.0 (expired token); the
# AGENTS.md rule "check `npm view` before considering the merge done" was not enough
# on its own.
#
# Two modes, two layers:
#   check-published-before-bump.sh <base-ref>
#     PR mode (CI's required `changeset-check` job): if this PR raises the version
#     from base, base's version must be on npm. Only fires when CI runs on the PR —
#     the bot's Version Packages PR gets no CI until someone closes and reopens it
#     (release.yml's GITHUB_TOKEN note), hence the second layer.
#   check-published-before-bump.sh --pending-changesets
#     release.yml, before changesets/action: if a non-empty changeset is pending (so
#     the action is about to open or update a Version Packages PR), the CURRENT version
#     must be on npm — so the bump PR is never even written while it would strand X.
#     With nothing pending the action publishes instead, and this never blocks that.
#
# Fails CLOSED: if npm can't be asked (network, registry outage), the bump waits — a
# delayed release is recoverable, a skipped version is not. A downgrade (reverting an
# unpublished bump) and an unchanged version always pass, without calling npm.
#
# `NPM` overrides the npm binary (tests use a stub).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

MODE="${1:?usage: check-published-before-bump.sh <base-ref> | --pending-changesets}"
NPM="${NPM:-npm}"
SELF="check-published-before-bump"

field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s)[process.argv[1]]??"")))' "$1"; }

# Exit 0 if $1 is a strictly higher version than $2 (major.minor.patch, numerically;
# an equal core counts as higher — a prerelease <-> release move still strands one).
is_raise() {
  node -e 'const c=v=>v.split(/[-+]/)[0].split(".").map(Number);const[a,b]=[c(process.argv[1]),c(process.argv[2])];for(let i=0;i<3;i++){if((a[i]||0)!==(b[i]||0))process.exit((a[i]||0)>(b[i]||0)?0:1)}process.exit(process.argv[1]===process.argv[2]?1:0)' "$1" "$2"
}

# Exit 0 if $1@$2 is on npm. stdout alone is compared (npm prints warnings — an unknown
# `.npmrc` key, a deprecation — on stderr, and those must not fail a real bump); stderr
# is kept only to explain a failure. Compared, not just the exit code: older npm exited
# 0 with empty output for a missing version.
NPM_ERR=""
is_published() {
  local out errfile
  errfile="$(mktemp)"
  if out="$("$NPM" view "$1@$2" version 2>"$errfile")" && [ "$out" = "$2" ]; then
    rm -f "$errfile"
    return 0
  fi
  NPM_ERR="$(cat "$errfile")${out:+$'\n'stdout: $out}"
  rm -f "$errfile"
  return 1
}

# How many changesets would make changesets/action open a Version Packages PR rather
# than publish: files `@changesets/read` reads (it skips README.md in any case,
# AGENTS.md, CLAUDE.md, GEMINI.md and dotfiles), minus empty ones (`--empty`: no
# package in the frontmatter — the action neither versions nor publishes for those),
# minus those pre mode's pre.json already consumed.
pending_changesets() {
  node -e '
    const fs = require("fs"), dir = ".changeset"
    if (!fs.existsSync(dir)) { console.log(0); process.exit(0) }
    let consumed = []
    try { consumed = JSON.parse(fs.readFileSync(dir + "/pre.json", "utf8")).changesets ?? [] } catch {}
    const skip = (f) => f.startsWith(".") || /^readme\.md$/i.test(f) || ["AGENTS.md", "CLAUDE.md", "GEMINI.md"].includes(f)
    const bumps = (text) => {
      const m = /^---\r?\n([\s\S]*?)\r?\n?---/.exec(text)
      return m !== null && m[1].split(/\r?\n/).some((l) => l.trim() !== "")
    }
    console.log(fs.readdirSync(dir).filter((f) => f.endsWith(".md") && !skip(f) && !consumed.includes(f.slice(0, -3)))
      .filter((f) => bumps(fs.readFileSync(dir + "/" + f, "utf8"))).length)'
}

refuse() { # $1 = name, $2 = unpublished version, $3 = what would strand it
  echo "$SELF: $3,"
  echo "but $1@$2 is not on npm (or npm could not be reached):"
  printf '%s\n' "${NPM_ERR:-(no output)}" | sed 's/^/  /'
  echo
  echo "That would make $2 permanently unpublishable (\`changeset publish\` only ever"
  echo "publishes the version package.json currently says). Publish $2 first: fix the"
  echo "cause (e.g. renew NPM_TOKEN), re-run the Release workflow run that failed for it"
  echo "(\`gh run rerun <id>\` — a re-run uses that run's original commit), then re-run"
  echo "this check. A run too old to re-run: publish by hand from the commit that set"
  echo "package.json to $2 (\`pnpm build && npm publish\`), then push its v$2 tag."
  exit 1
}

if [ "$MODE" = "--pending-changesets" ]; then
  PENDING="$(pending_changesets)"
  if [ "$PENDING" = "0" ]; then
    echo "$SELF: no pending non-empty changeset (this run publishes, not bumps) — skipping."
    exit 0
  fi
  NAME="$(field name <package.json)"
  VERSION="$(field version <package.json)"
  if [ "$(field private <package.json)" = "true" ]; then
    echo "$SELF: $NAME is private — skipping."
    exit 0
  fi
  if is_published "$NAME" "$VERSION"; then
    echo "$SELF: $NAME@$VERSION is on npm; OK to open a Version Packages PR."
    exit 0
  fi
  refuse "$NAME" "$VERSION" "$PENDING pending changeset(s) would open a Version Packages PR bumping $NAME past $VERSION"
fi

BASE_REF="$MODE"
if ! BASE_JSON="$(git show "$BASE_REF:package.json" 2>/dev/null)" || [ ! -f package.json ]; then
  echo "$SELF: no package.json on one side of $BASE_REF..HEAD — skipping."
  exit 0
fi
# Name and `private` from the BASE: the version at risk is base's, under base's name.
NAME="$(printf '%s' "$BASE_JSON" | field name)"
BASE_VERSION="$(printf '%s' "$BASE_JSON" | field version)"
HEAD_VERSION="$(field version <package.json)"

if [ "$BASE_VERSION" = "$HEAD_VERSION" ]; then
  echo "$SELF: version unchanged ($HEAD_VERSION) — skipping."
  exit 0
fi
if ! is_raise "$HEAD_VERSION" "$BASE_VERSION"; then
  echo "$SELF: version goes down ($BASE_VERSION -> $HEAD_VERSION), nothing stranded by it — skipping."
  exit 0
fi
if [ "$(printf '%s' "$BASE_JSON" | field private)" = "true" ]; then
  echo "$SELF: $NAME is private — skipping."
  exit 0
fi
if is_published "$NAME" "$BASE_VERSION"; then
  echo "$SELF: $NAME@$BASE_VERSION is on npm; bump to $HEAD_VERSION OK."
  exit 0
fi
refuse "$NAME" "$BASE_VERSION" "this PR bumps $NAME from $BASE_VERSION to $HEAD_VERSION"
