// Thin argv-only entrypoint for src/devTools/BenchReport.ts (see that module's header
// for why): rewrites a `vitest bench --reporter=json` report file in place (benchmark names made
// relative to <root>, the directory vitest ran in) into the
// legacy bench shape scripts/bench-assert.ts and the bench-cli-*.ts scripts read.
// A file already in the legacy shape is left equivalent, so it's safe to run on both
// sides of a comparison regardless of which vitest major each ref uses.

import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { Data, Effect, FileSystem } from 'effect'

import { encodeBenchReportJson, normalizeBenchReportJson } from '../src/devTools/BenchReport.ts'

class UsageError extends Data.TaggedError('UsageError')<{ readonly message: string }> {}

const program = Effect.gen(function* () {
  const [reportPath, root] = process.argv.slice(2)
  if (reportPath === undefined || root === undefined) {
    return yield* Effect.fail(
      new UsageError({ message: 'usage: bench-normalize.ts <report.json> <root>  (rewrites the file in place)' }),
    )
  }
  const fs = yield* FileSystem.FileSystem
  // vitest reports file names symlink-resolved; resolve `root` the same way so names
  // come out repo-relative even when the caller's cwd is a symlinked path (macOS /var).
  const realRoot = yield* fs.realPath(root)
  const report = yield* normalizeBenchReportJson(yield* fs.readFileString(reportPath), realRoot)
  yield* fs.writeFileString(reportPath, yield* encodeBenchReportJson(report))
})

if (process.argv[1] === import.meta.filename) {
  NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)))
}
