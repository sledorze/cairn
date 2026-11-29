import * as fs from 'node:fs'
import * as path from 'node:path'

import { NodeServices } from '@effect/platform-node'
import { expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'

import { sourceHashTag } from '../../core/summaries/DocSummaries.ts'
import { hashContent } from '../../core/hashing.ts'
import { DocsFsLive } from '../../io/DocsFs.ts'
import { makeTempProject } from '../../testSupport/tempProject.ts'
import { checkSummaries, stampSummaries, summaryExitCode } from './CheckSummaries.ts'

// Issue #157, on a real filesystem: `--stamp` strips the legacy in-content stamp from
// every summary on every run, so what it is allowed to remove is a content-mutation
// boundary (AGENTS.md). Before: the first stamp-shaped comment ANYWHERE in a summary,
// so a summary quoting the old format lost that line on every `--stamp`.

const big = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
const prose = `# A\n\nThe old format looked like:\n\n${sourceHashTag('c'.repeat(64))}\n`
const frontMatter = '---\ntitle: B\n---\n'

const project = Effect.acquireRelease(
  Effect.sync(() =>
    makeTempProject('legacy-stamps', {
      'docs/_SUMMARY.md': '- [a](a.md)\n- [b](b.md)\n',
      'docs/a.md': big,
      'docs/a.summary.md': prose,
      'docs/b.md': `${big}\nb`,
      // Old cairn kept rewriting a stamp in place, so one moved below front matter
      // (prepending it above broke the front matter) is a real, cairn-written stamp.
      'docs/b.summary.md': `${frontMatter}${sourceHashTag(hashContent(`${big}\nb`))}\n\n# B\n`,
    }),
  ),
  (p) => Effect.sync(() => p.dispose()),
)

const read = (root: string, rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8')

it.layer(Layer.mergeAll(DocsFsLive).pipe(Layer.provideMerge(NodeServices.layer)))(
  'legacy stamps on disk',
  (layerIt) => {
    layerIt.effect('--stamp leaves a quoted stamp in prose alone and strips a real one below front matter', () =>
      Effect.gen(function* () {
        const p = yield* project
        const args = { base: p.root, roots: [path.join(p.root, 'docs')], thresholdLines: 30 }

        const before = yield* checkSummaries(args)
        const legacy = before.todo.filter((n) => n.legacyStamp).map((n) => path.relative(p.root, n.path))
        expect(legacy).toStrictEqual(['docs/b.summary.md'])

        const result = yield* stampSummaries(args)
        expect(result.migrated).toBe(1)
        expect(read(p.root, 'docs/a.summary.md')).toBe(prose)
        expect(read(p.root, 'docs/b.summary.md')).toBe(`${frontMatter}# B\n`)
        expect(summaryExitCode(yield* checkSummaries(args))).toBe(0)
      }),
    )
  },
)
