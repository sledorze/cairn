#!/usr/bin/env bash
# Runs the vitest bench suite of the CURRENT directory's ref and writes a bench report
# in the legacy `{ files: [{ groups: [{ benchmarks: [{ name, mean? }] }] }] }` shape
# that scripts/bench-assert.ts and the bench-cli-*.ts scripts read.
#
#   usage: bench-run.sh <out.json> <head-dir>
#
# <head-dir> is the checkout whose scripts/bench-normalize.ts does the conversion (HEAD's
# copy, same "HEAD's scripts, each ref's own build" reasoning as bench-guard.sh/bench.yml:
# an older base ref won't have this script yet).
#
# Why: vitest 5 removed `vitest bench --outputJson` (bench-guard.sh/bench.yml failed with
# `Unknown option --outputJson` since #214). vitest >=5 writes `--reporter=json`, which
# bench-normalize.ts converts; vitest <5 (an older base ref) still gets `--outputJson`,
# so a comparison across the vitest 4 -> 5 boundary still produces two readable reports.
#
# A non-zero vitest exit is tolerated on purpose: vitest exits 1 for a benchmark that
# throws (bench-normalize.ts turns that into a mean-less entry bench-assert.ts reports as
# CRASHED) and for a ref with zero *.bench.ts files (bench-assert.ts's own comparedCount
# check judges that). A bench FILE that fails as a whole (import/collect error) still
# fails here, via bench-normalize.ts's BenchSuiteFailedError — as an un-tolerated vitest
# exit did before. A missing report file (the command never completed) fails too.
set -euo pipefail

OUT_ARG="${1:?usage: bench-run.sh <out.json> <head-dir>}"
HEAD_DIR="${2:?usage: bench-run.sh <out.json> <head-dir>}"
# Absolute, since the normalize step below runs from <head-dir>.
case "$OUT_ARG" in /*) OUT="$OUT_ARG" ;; *) OUT="$(pwd)/$OUT_ARG" ;; esac

test -f ./node_modules/vitest/package.json || {
  echo "bench-run: no vitest installed in $(pwd) (run pnpm install first)" >&2
  exit 1
}

VITEST_MAJOR="$(node -p "require('./node_modules/vitest/package.json').version.split('.')[0]")"
rm -f "$OUT"
if [ "$VITEST_MAJOR" -ge 5 ]; then
  pnpm exec vitest bench --run --reporter=json --outputFile "$OUT" >/dev/null || true
else
  pnpm exec vitest bench --run --outputJson "$OUT" >/dev/null || true
fi
test -f "$OUT" || { echo "bench-run: vitest bench (v$VITEST_MAJOR) produced no report at $OUT" >&2; exit 1; }
# Physical path: vitest reports file names symlink-resolved (macOS /var -> /private/var).
REF_DIR="$(pwd -P)"
(cd "$HEAD_DIR" && pnpm exec tsx scripts/bench-normalize.ts "$OUT" "$REF_DIR")
