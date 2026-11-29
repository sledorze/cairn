import { expect, it } from '@effect/vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

import { Effect } from 'effect'
import { describe } from 'vitest'

import { normalizeBenchReportJson } from '../src/devTools/BenchReport.ts'
import { compareReports } from './bench-assert.ts'

const vitest5 = (tasks: readonly { readonly name: string; readonly mean?: number; readonly failed?: boolean }[]) =>
  JSON.stringify({
    testResults: [
      {
        assertionResults: tasks.map((task) => ({
          ancestorTitles: ['grp'],
          benchmarks:
            task.failed === true
              ? []
              : [{ name: `grp > ${task.name}`, tasks: [{ latency: { mean: task.mean }, name: task.name }] }],
          status: task.failed === true ? 'failed' : 'passed',
          title: task.name,
        })),
        name: '/repo/x.bench.ts',
      },
    ],
  })

// End-to-end through the real gate: normalized vitest 5 reports, compared by the same
// compareReports bench-guard.sh/bench.yml use.
describe('bench-assert on normalized vitest 5 reports', () => {
  it.effect('matches benchmarks by name across two vitest 5 runs and flags a real slowdown', () =>
    Effect.gen(function* () {
      const before = yield* normalizeBenchReportJson(
        vitest5([
          { mean: 1, name: 'a' },
          { mean: 1, name: 'b' },
        ]),
        '/repo',
      )
      const after = yield* normalizeBenchReportJson(
        vitest5([
          { mean: 1, name: 'a' },
          { mean: 3, name: 'b' },
        ]),
        '/repo',
      )
      const result = compareReports(before, after, 1.5)
      expect(result.comparedCount).toBe(2)
      expect(result.regressions.map((r) => r.name)).toEqual(['x.bench.ts > grp > b'])
    }),
  )

  it.effect('reports a benchmark that now throws as CRASHED, not as silently missing', () =>
    Effect.gen(function* () {
      const before = yield* normalizeBenchReportJson(vitest5([{ mean: 1, name: 'a' }]), '/repo')
      const after = yield* normalizeBenchReportJson(vitest5([{ failed: true, name: 'a' }]), '/repo')
      const result = compareReports(before, after, 1.5)
      expect(result.comparedCount).toBe(1)
      expect(result.regressions).toEqual([
        expect.objectContaining({ crashed: true, name: 'x.bench.ts > grp > a', ratio: Number.POSITIVE_INFINITY }),
      ])
    }),
  )
})

// BenchReport.ts names a CRASHED benchmark by its test title (a crash leaves no bench task
// to name it by), so a crash is matched against "before" only while every benchmark's
// `test(title, …)` wraps exactly one `bench(title, …)` with the identical title. Enforced
// here rather than assumed: a mismatch would turn a future crash into a silent skip.
describe('bench naming convention BenchReport.ts relies on', () => {
  const benchFiles = fs
    .readdirSync('src', { encoding: 'utf8', recursive: true })
    .filter((f) => f.endsWith('.bench.ts'))
    .map((f) => path.join('src', f))
  const benchTest =
    /test\(\s*(['"`])(?<title>.*?)\1,\s*async\s*\(\{\s*bench\s*\}\)\s*=>\s*\{\s*(?:\/\/[^\n]*\n\s*)*await bench\(\s*(['"`])(?<name>.*?)\3/gsu

  it('finds the bench files at all (not vacuously passing)', () => {
    expect(benchFiles.length).toBeGreaterThan(0)
  })

  it.each(benchFiles)('%s: every bench test wraps one bench() with its own title', (file) => {
    const source = fs.readFileSync(file, 'utf8')
    const fixtureCount = source.match(/async \(\{ bench \}\)/gu)?.length ?? 0
    const pairs = [...source.matchAll(benchTest)].map((m) => [m.groups?.title, m.groups?.name])
    expect(pairs).toHaveLength(fixtureCount)
    expect(pairs.filter(([title, name]) => title !== name)).toEqual([])
  })
})
