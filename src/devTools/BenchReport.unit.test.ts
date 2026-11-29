import { expect, it } from '@effect/vitest'
import { Effect, Exit } from 'effect'
import { describe } from 'vitest'

import { BenchSuiteFailedError, encodeBenchReportJson, normalizeBenchReportJson } from './BenchReport.ts'

const ROOT = '/repo'

// Trimmed from a real `vitest bench --run --reporter=json` (vitest 5.1.2) report: one
// file with a passing benchmark and one whose function throws — vitest 5 reports the
// latter as a FAILED test with `benchmarks: []`, no measurement at all.
const vitest5Report = {
  numTotalTests: 3,
  testResults: [
    {
      assertionResults: [
        {
          ancestorTitles: ['grp'],
          benchmarks: [],
          failureMessages: ['Error: x'],
          fullName: 'grp boom',
          status: 'failed',
          title: 'boom',
        },
        {
          ancestorTitles: ['grp'],
          benchmarks: [
            {
              name: 'grp > ok',
              tasks: [{ latency: { mean: 0.25, p99: 1 }, name: 'ok', rank: 1, throughput: { mean: 4 } }],
            },
          ],
          fullName: 'grp ok',
          status: 'passed',
          title: 'ok',
        },
        { ancestorTitles: ['grp'], benchmarks: [], fullName: 'grp later', status: 'skipped', title: 'later' },
      ],
      name: '/repo/src/core/x.bench.ts',
      status: 'failed',
    },
    { assertionResults: [], name: '/repo/src/core/empty.bench.ts', status: 'passed' },
  ],
}

describe('normalizing a vitest 5 --reporter=json bench report', () => {
  it.effect(
    'maps each task to vitest 4\'s own naming: "<root-relative file> > <describe chain>" / "<bench name>"',
    () =>
      Effect.gen(function* () {
        const report = yield* normalizeBenchReportJson(JSON.stringify(vitest5Report), ROOT)
        expect(report.files).toHaveLength(1)
        expect(report.files[0]?.filepath).toBe('/repo/src/core/x.bench.ts')
        // Exactly the key a vitest 4 `--outputJson` run of the same file produced (see
        // the cross-version test below) — not vitest 5's own group name 'grp > ok'.
        expect(report.files[0]?.groups).toContainEqual({
          benchmarks: [{ mean: 0.25, name: 'ok' }],
          fullName: 'src/core/x.bench.ts > grp',
        })
      }),
  )

  it.effect('names match a vitest 4 report of the same benchmark, so a 4 -> 5 comparison is not vacuous', () =>
    Effect.gen(function* () {
      // Shape (trimmed) of a real vitest 4.1.11 `--outputJson` report, v0.14.0's own suite.
      const vitest4 = {
        files: [
          {
            filepath: '/repo/src/core/x.bench.ts',
            groups: [{ benchmarks: [{ mean: 0.2, name: 'ok' }], fullName: 'src/core/x.bench.ts > grp' }],
          },
        ],
      }
      const before = yield* normalizeBenchReportJson(JSON.stringify(vitest4), ROOT)
      const after = yield* normalizeBenchReportJson(JSON.stringify(vitest5Report), ROOT)
      const keys = (r: typeof before) =>
        r.files.flatMap((f) => f.groups.flatMap((g) => g.benchmarks.map((b) => `${g.fullName} > ${b.name}`)))
      expect(keys(after)).toContain(keys(before)[0])
    }),
  )

  it.effect('keeps a crashed (failed) benchmark as a mean-less entry under the name a passing run would use', () =>
    Effect.gen(function* () {
      const report = yield* normalizeBenchReportJson(JSON.stringify(vitest5Report), ROOT)
      // Same `fullName > name` key a passing run of `boom` produces ('src/core/x.bench.ts > grp' > 'boom'),
      // so bench-assert.ts matches it against "before" and reports it CRASHED instead of
      // silently skipping it as "missing from after".
      expect(report.files[0]?.groups).toContainEqual({
        benchmarks: [{ name: 'boom' }],
        fullName: 'src/core/x.bench.ts > grp',
      })
    }),
  )

  it.effect('never invents a crash for a skipped test, and drops files with no benchmarks', () =>
    Effect.gen(function* () {
      const report = yield* normalizeBenchReportJson(JSON.stringify(vitest5Report), ROOT)
      const names = report.files.flatMap((file) => file.groups.flatMap((group) => group.benchmarks.map((b) => b.name)))
      expect(names.toSorted()).toEqual(['boom', 'ok'])
    }),
  )

  it.effect('passes a legacy --outputJson report (a pre-vitest-5 base ref) through unchanged', () =>
    Effect.gen(function* () {
      const legacy = {
        files: [{ filepath: 'a.bench.ts', groups: [{ benchmarks: [{ mean: 1.5, name: 'x' }], fullName: 'g' }] }],
      }
      expect(yield* normalizeBenchReportJson(JSON.stringify(legacy), ROOT)).toEqual(legacy)
    }),
  )

  it.effect('fails in the error channel (not a throw, not a silent empty report) for neither shape', () =>
    Effect.gen(function* () {
      const wrongShape = yield* Effect.exit(normalizeBenchReportJson('{"notAReport":true}', ROOT))
      const notJson = yield* Effect.exit(normalizeBenchReportJson('not json', ROOT))
      expect(Exit.isFailure(wrongShape)).toBeTruthy()
      expect(Exit.isFailure(notJson)).toBeTruthy()
    }),
  )

  it.effect('fails with BenchSuiteFailedError when a bench FILE fails as a whole (import/collect error)', () =>
    Effect.gen(function* () {
      // Real vitest 5.1.2 shape for a file whose import no longer resolves.
      const report = {
        testResults: [
          {
            assertionResults: [],
            message: "Cannot find module './gone.ts'",
            name: '/repo/src/core/y.bench.ts',
            status: 'failed',
          },
        ],
      }
      const exit = yield* Effect.exit(normalizeBenchReportJson(JSON.stringify(report), ROOT))
      expect(exit).toStrictEqual(
        Exit.fail(
          new BenchSuiteFailedError({ file: 'src/core/y.bench.ts', message: "Cannot find module './gone.ts'" }),
        ),
      )
    }),
  )

  it.effect('counts a test SKIPPED because its own file failed (throwing beforeAll) as a crash', () =>
    Effect.gen(function* () {
      // Real vitest 5.1.2 shape for a file whose beforeAll throws.
      const report = {
        testResults: [
          {
            assertionResults: [{ ancestorTitles: ['h'], benchmarks: [], status: 'skipped', title: 'h' }],
            message: '',
            name: '/repo/src/core/h.bench.ts',
            status: 'failed',
          },
        ],
      }
      const normalized = yield* normalizeBenchReportJson(JSON.stringify(report), ROOT)
      expect(normalized.files[0]?.groups).toEqual([
        { benchmarks: [{ name: 'h' }], fullName: 'src/core/h.bench.ts > h' },
      ])
    }),
  )

  it.effect('round-trips through encodeBenchReportJson', () =>
    Effect.gen(function* () {
      const report = yield* normalizeBenchReportJson(JSON.stringify(vitest5Report), ROOT)
      expect(yield* normalizeBenchReportJson(yield* encodeBenchReportJson(report), ROOT)).toEqual(report)
    }),
  )
})
