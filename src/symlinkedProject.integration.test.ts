import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { NodeServices } from '@effect/platform-node'
import { expect, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'

import { expandRoots } from './config.ts'
import { toPosix } from './core/paths.ts'
import { DocsFs, DocsFsLive } from './io/DocsFs.ts'
import { GitFs, GitFsLive } from './io/Git.ts'
import { runGit } from './testSupport/testGit.ts'

// A project reached THROUGH a symlinked directory — macOS's own `/var` -> `/private/var`
// (every `os.tmpdir()` path there), `/tmp` -> `/private/tmp`, or any symlinked checkout.
// Each site below compared a real (symlink-resolved) path against the project path as
// GIVEN, so on such a path cairn: failed every root as a "symlink pointing OUTSIDE the
// project" (config.ts), dropped every in-root symlinked doc (DocsFs.ts), and reported
// nested worktrees in git's realpath spelling so cli.ts's ignore globs never matched
// them (Git.ts). This builds the symlink explicitly, so it fails on Linux CI too — not
// only on a macOS machine whose temp dir happens to be symlinked.
const TestLayer = Layer.mergeAll(DocsFsLive, GitFsLive).pipe(Layer.provideMerge(NodeServices.layer))

interface SymlinkedProject {
  /** The project directory, spelled through the symlinked parent. */
  readonly project: string
  /** A linked git worktree nested inside `project`, same spelling. */
  readonly worktree: string
  /** A linked git worktree OUTSIDE `project` (a sibling under the same symlinked parent). */
  readonly siblingWorktree: string
  /** A linked git worktree outside BOTH the symlink and its target. */
  readonly outsideWorktree: string
}

/** A real, git-initialised project under a symlinked parent directory, removed when
 * the test's scope closes. */
const symlinkedProject = Effect.acquireRelease(
  Effect.sync((): SymlinkedProject & { readonly realParent: string; readonly linksDir: string } => {
    const created = fs.mkdtempSync(path.join(os.tmpdir(), 'cairn-symlinked-real-'))
    const realParent = fs.realpathSync(created)
    // The link sits at a different depth than its target, so `../` segments computed
    // from the real side land somewhere else entirely when joined onto the link side.
    const linksDir = `${realParent}-links`
    const linkParent = path.join(linksDir, 'nested', 'link')
    fs.mkdirSync(path.dirname(linkParent), { recursive: true })
    fs.symlinkSync(realParent, linkParent, 'dir')
    const project = path.join(linkParent, 'proj')
    fs.mkdirSync(path.join(project, 'docs'), { recursive: true })
    fs.writeFileSync(path.join(project, 'docs', 'target.md'), '# target\n')
    fs.symlinkSync('target.md', path.join(project, 'docs', 'link.md'))
    runGit(project, 'init', '-q')
    runGit(project, 'config', 'user.email', 'test@example.com')
    runGit(project, 'config', 'user.name', 'Test')
    runGit(project, 'add', 'docs')
    runGit(project, 'commit', '-q', '-m', 'initial')
    const worktree = path.join(project, '.claude', 'worktrees', 'wt')
    fs.mkdirSync(path.dirname(worktree), { recursive: true })
    runGit(project, 'worktree', 'add', '-q', '-b', 'wt', worktree)
    const siblingWorktree = path.join(linkParent, 'sibling-wt')
    runGit(project, 'worktree', 'add', '-q', '-b', 'sib', siblingWorktree)
    const outsideWorktree = `${realParent}-outside-wt`
    runGit(project, 'worktree', 'add', '-q', '-b', 'out', outsideWorktree)
    return { linksDir, outsideWorktree, project, realParent, siblingWorktree, worktree }
  }),
  ({ linksDir, outsideWorktree, realParent }) =>
    Effect.sync(() => {
      fs.rmSync(outsideWorktree, { force: true, recursive: true })
      fs.rmSync(linksDir, { force: true, recursive: true })
      fs.rmSync(realParent, { force: true, recursive: true })
    }),
)

it.layer(TestLayer)('a project reached through a symlinked directory', (layerIt) => {
  layerIt.effect('expandRoots() accepts a plain, non-symlinked root (no false "points OUTSIDE" error)', () =>
    Effect.gen(function* () {
      const { project } = yield* symlinkedProject
      const dirs = yield* expandRoots(project, ['docs'])
      expect(dirs.map(toPosix)).toEqual([toPosix(path.join(project, 'docs'))])
    }),
  )

  layerIt.effect('DocsFs keeps an in-root symlinked doc instead of dropping it as "outside every root"', () =>
    Effect.gen(function* () {
      const { project } = yield* symlinkedProject
      const dfs = yield* DocsFs
      const files = yield* dfs.listFiles([path.join(project, 'docs')])
      const expected = [path.join(project, 'docs', 'link.md'), path.join(project, 'docs', 'target.md')]
      expect(files.map(toPosix).toSorted()).toEqual(expected.map(toPosix).toSorted())
    }),
  )

  layerIt.effect("GitFs reports a nested worktree in the project path as given, not git's realpath spelling", () =>
    Effect.gen(function* () {
      const { outsideWorktree, project, siblingWorktree, worktree } = yield* symlinkedProject
      const gitFs = yield* GitFs
      const dirs = yield* gitFs.listWorktreeDirs(project)
      expect(dirs).toContain(toPosix(worktree))
      // A worktree OUTSIDE the project is spelled from the shared (symlinked) parent, not
      // by joining `../` onto `project` — that produced a path that doesn't exist once
      // the symlink sits between them (caught by an adversarial review).
      expect(dirs).toContain(toPosix(siblingWorktree))
      expect(dirs).toContain(toPosix(outsideWorktree))
      expect(dirs.every((d) => fs.existsSync(d))).toBeTruthy()
      expect(dirs).toHaveLength(3)
    }),
  )

  // The fallbacks: a path that can't be resolved at all is compared as given, never a
  // crash and never a silent "inside".
  layerIt.effect('expandRoots() with a cwd that does not exist resolves nothing, without failing', () =>
    Effect.gen(function* () {
      const { realParent } = yield* symlinkedProject
      expect(yield* expandRoots(path.join(realParent, 'does-not-exist'), ['docs'])).toEqual([])
    }),
  )

  layerIt.effect('DocsFs still excludes an escaping symlink when another root cannot be resolved', () =>
    Effect.gen(function* () {
      const { project, realParent } = yield* symlinkedProject
      const outside = `${realParent}-escape-target.md`
      fs.writeFileSync(outside, '# outside\n')
      fs.symlinkSync(outside, path.join(project, 'docs', 'escape.md'))
      const dfs = yield* DocsFs
      const files = yield* dfs.listFiles([path.join(project, 'docs'), path.join(realParent, 'missing-root')])
      fs.rmSync(outside, { force: true })
      expect(files.map(toPosix)).not.toContain(toPosix(path.join(project, 'docs', 'escape.md')))
      expect(files.map(toPosix)).toContain(toPosix(path.join(project, 'docs', 'link.md')))
    }),
  )
})
