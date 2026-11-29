// Converts vitest 5's `--reporter=json` output into the bench report shape every
// downstream consumer here reads — scripts/bench-assert.ts, scripts/bench-cli-startup.ts,
// and BenchCliCheck.ts's `VitestBenchReportSchema`:
//   { files: [{ filepath, groups: [{ fullName, benchmarks: [{ name, mean? }] }] }] }
// Thin entrypoint: scripts/bench-normalize.ts (same "tested logic lives in src/,
// argv-only wrapper in scripts/" split as BenchCliCheck.ts).
//
// Why this exists: vitest 5 removed `vitest bench --outputJson`, the flag that used to
// write that shape directly — scripts/bench-guard.sh and .github/workflows/bench.yml
// failed outright with `CACError: Unknown option --outputJson` from the vitest 5
// upgrade (#214) on. Converting once, here, keeps every consumer above unchanged.
//
// Names reproduce vitest 4's exactly — group `fullName` = `<root-relative file> >
// <describe chain>`, benchmark `name` = the `bench(name, …)` name — because bench-assert.ts
// matches "before" and "after" by `fullName > name`. vitest 5's own group name
// (`<describe chain> > <test title>`) would match 0 benchmarks whenever one side of a
// comparison is still on vitest 4 (bench.yml compares release tags, and v0.14.0 is),
// which bench-assert.ts correctly fails as a vacuous comparison. Confirmed by running both.
//
// The one thing a naive conversion would silently lose: a benchmark whose function
// throws. vitest 5 reports it as a FAILED test with `benchmarks: []`, so mapping only
// `benchmarks[]` would drop it — and bench-assert.ts would then see it as merely
// "missing from after" (skipped), not as a crash. bench-assert.ts deliberately treats a
// missing `mean` as the worst possible regression (see its module comment), so a failed
// test is emitted here as one entry with NO `mean`. With no task left to name it, it is
// named by its test title — this repo's bench convention (`test(title, …)` wraps exactly
// one `bench(title, …)` with the identical title, true of every *.bench.ts) makes that the
// same name a passing run produces, so the crash is matched against "before"
// (scripts/bench-normalize.unit.test.ts enforces that convention on every *.bench.ts).
// A test SKIPPED because its own file failed (a throwing `beforeAll`) is a crash too.
//
// A bench FILE that fails before running anything (an import that no longer resolves,
// a throw while collecting) has no tests at all to carry a crash entry, so it fails the
// whole conversion with `BenchSuiteFailedError` — otherwise every benchmark in it would
// just vanish from "after", skipped by bench-assert.ts rather than reported.
//
// A report already in the legacy shape (a pre-vitest-5 ref, run with `--outputJson`)
// decodes as-is and passes through, so this is safe on either side of a comparison.

import * as path from 'node:path'

import { Data, Effect, Schema } from 'effect'

import type { VitestBenchReportShape } from './BenchCliCheck.ts'
import { VitestBenchReportSchema } from './BenchCliCheck.ts'

const Vitest5LatencySchema = Schema.Struct({ mean: Schema.optional(Schema.Number) })

const Vitest5TaskSchema = Schema.Struct({
  latency: Schema.optional(Vitest5LatencySchema),
  name: Schema.String,
})

const Vitest5BenchGroupSchema = Schema.Struct({ name: Schema.String, tasks: Schema.Array(Vitest5TaskSchema) })

const Vitest5AssertionSchema = Schema.Struct({
  ancestorTitles: Schema.Array(Schema.String),
  benchmarks: Schema.optional(Schema.Array(Vitest5BenchGroupSchema)),
  status: Schema.String,
  title: Schema.String,
})

const Vitest5FileSchema = Schema.Struct({
  assertionResults: Schema.Array(Vitest5AssertionSchema),
  message: Schema.optional(Schema.String),
  name: Schema.String,
  status: Schema.optional(Schema.String),
})

const Vitest5JsonReportSchema = Schema.Struct({ testResults: Schema.Array(Vitest5FileSchema) })

type Vitest5Assertion = Schema.Schema.Type<typeof Vitest5AssertionSchema>
type Vitest5File = Schema.Schema.Type<typeof Vitest5FileSchema>
type Vitest5JsonReport = Schema.Schema.Type<typeof Vitest5JsonReportSchema>
type BenchGroup = VitestBenchReportShape['files'][number]['groups'][number]

const AnyBenchReportSchema = Schema.Union([VitestBenchReportSchema, Vitest5JsonReportSchema])

/** A bench file that failed as a whole (import/collect error) — no benchmark in it ran. */
export class BenchSuiteFailedError extends Data.TaggedError('BenchSuiteFailedError')<{
  readonly file: string
  readonly message: string
}> {}

const groupsOf =
  (relativeFile: string, setupFailed: boolean) =>
  (assertion: Vitest5Assertion): readonly BenchGroup[] => {
    const fullName = [relativeFile, ...assertion.ancestorTitles].join(' > ')
    const benchmarks = assertion.benchmarks ?? []
    if (benchmarks.length > 0) {
      return benchmarks.map((group) => ({
        benchmarks: group.tasks.map((task) =>
          task.latency?.mean === undefined ? { name: task.name } : { mean: task.latency.mean, name: task.name },
        ),
        fullName,
      }))
    }
    // A crashed benchmark: a test that FAILED, or one SKIPPED because its own file's
    // setup failed (a throwing `beforeAll` — see `failedByItsOwnSetup`). A test skipped/todo'd in a passing file never had a
    // measurement to lose — emitting it would invent a "crash" that bench-assert.ts
    // would then (correctly, for a real one) fail the gate on.
    const crashed = assertion.status === 'failed' || (setupFailed && assertion.status === 'skipped')
    if (!crashed) {
      return []
    }
    return [{ benchmarks: [{ name: assertion.title }], fullName }]
  }

/** vitest 4's own file prefix: `root`-relative, always `/`-separated. */
const relativeTo = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/')

/** The file failed, but no test in it did: its failure came from file-level setup (a
 * throwing `beforeAll`), so the tests it left `skipped` never ran. A file that failed
 * because one benchmark crashed keeps its genuinely skipped tests as skipped. */
const failedByItsOwnSetup = (file: Vitest5File): boolean =>
  file.status === 'failed' && !file.assertionResults.some((a) => a.status === 'failed')

const isSuiteFailure = (file: Vitest5File): boolean => file.status === 'failed' && file.assertionResults.length === 0

const fromVitest5 = (
  report: Vitest5JsonReport,
  root: string,
): Effect.Effect<VitestBenchReportShape, BenchSuiteFailedError> => {
  const suiteFailure = report.testResults.find(isSuiteFailure)
  if (suiteFailure !== undefined) {
    return Effect.fail(
      new BenchSuiteFailedError({
        file: relativeTo(root, suiteFailure.name),
        message: suiteFailure.message ?? '(no message)',
      }),
    )
  }
  return Effect.succeed({
    files: report.testResults
      .map((file) => ({
        filepath: file.name,
        groups: file.assertionResults.flatMap(groupsOf(relativeTo(root, file.name), failedByItsOwnSetup(file))),
      }))
      .filter((file) => file.groups.length > 0),
  })
}

/** An already-decoded report (either shape) in the legacy shape. `root` is the
 * directory vitest ran in (the ref's checkout), as a REAL path — vitest reports file
 * names symlink-resolved, so a logical root (macOS `/var/...`) would give `../`-laden
 * names matching nothing; file paths in benchmark names are relative to it, as vitest
 * 4's were. */
export const toLegacyBenchReport = (
  report: VitestBenchReportShape | Vitest5JsonReport,
  root: string,
): Effect.Effect<VitestBenchReportShape, BenchSuiteFailedError> =>
  'files' in report ? Effect.succeed(report) : fromVitest5(report, root)

/** Decodes a report file's raw JSON text — vitest 5 `--reporter=json`, or the legacy
 * `--outputJson` shape — into the legacy shape; a `SchemaError` if it is neither, a
 * `BenchSuiteFailedError` if a bench file failed as a whole (both in the error channel,
 * not thrown). */
export const normalizeBenchReportJson = (
  text: string,
  root: string,
): Effect.Effect<VitestBenchReportShape, Schema.SchemaError | BenchSuiteFailedError> =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(AnyBenchReportSchema))(text).pipe(
    Effect.flatMap((report) => toLegacyBenchReport(report, root)),
  )

/** The legacy-shape report as JSON text, for writing back to the report file. */
export const encodeBenchReportJson = (report: VitestBenchReportShape): Effect.Effect<string, Schema.SchemaError> =>
  Schema.encodeEffect(Schema.fromJsonString(VitestBenchReportSchema))(report)
