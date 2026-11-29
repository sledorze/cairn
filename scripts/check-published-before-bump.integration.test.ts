// Real-subprocess proof for check-published-before-bump.sh (issue #187): a real
// disposable git repo whose `main` holds one package.json version and whose branch
// holds another, run against a stub `npm` (via the script's `NPM` override) that
// answers like the real registry does — so the script runs exactly as in CI, minus
// the network.

import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'

import { runGit } from '../src/testSupport/testGit.ts'

const SCRIPT = path.resolve(import.meta.dirname, 'check-published-before-bump.sh')

/** A fresh temp dir, removed when the test's scope closes. */
const tempDir = (prefix: string) =>
  Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), prefix))),
    (dir) => Effect.sync(() => fs.rmSync(dir, { force: true, recursive: true })),
  )

const pkg = (version: string, extra: string, name = '@scope/pkg'): string =>
  `{ "name": "${name}", "version": "${version}"${extra} }\n`

/** A repo with `main` at `baseVersion` and a checked-out `feature` branch at
 * `headVersion` (one commit ahead either way, so the diff is never empty). */
const repo = (baseVersion: string, headVersion: string, extra = '', headName = '@scope/pkg') =>
  Effect.gen(function* () {
    const root = yield* tempDir('check-published-')
    fs.writeFileSync(path.join(root, 'package.json'), pkg(baseVersion, extra))
    runGit(root, 'init', '-q', '-b', 'main')
    // testGit's env hides every global git config, so a fixture needs its own
    // identity (a CI runner has no fallback author; a dev machine may).
    runGit(root, 'config', 'user.email', 'test@example.com')
    runGit(root, 'config', 'user.name', 'Test')
    runGit(root, 'add', '-A')
    runGit(root, 'commit', '-q', '-m', 'init')
    runGit(root, 'checkout', '-q', '-b', 'feature')
    fs.writeFileSync(path.join(root, 'package.json'), pkg(headVersion, extra, headName))
    fs.writeFileSync(path.join(root, 'CHANGELOG.md'), '# changes\n')
    runGit(root, 'add', '-A')
    runGit(root, 'commit', '-q', '-m', 'bump')
    return root
  })

const NPM_BODIES: Record<'empty' | 'offline' | 'registry' | 'warn', (published: readonly string[]) => string> = {
  // Exits 0 with nothing printed: what older npm did for a missing version.
  empty: () => 'exit 0',
  offline: () => 'echo "npm error code ENOTFOUND" >&2; exit 1',
  // Current npm: prints the version if published, else E404 on stderr, exit 1.
  registry: (published: readonly string[]) => `v="\${2##*@}"
for p in ${published.join(' ')}; do [ "$p" = "$v" ] && { echo "$v"; exit 0; }; done
echo "npm error code E404" >&2; echo "npm error 404 No match found for version $v" >&2; exit 1`,
  // A published version, plus the kind of stderr warning an unknown `.npmrc` key causes.
  warn: (published: readonly string[]) =>
    `echo 'npm warn Unknown project config "auto-install-peers".' >&2\n${NPM_BODIES.registry(published)}`,
}

/** A stub `npm` that records each call (`calls()`) and answers `view <pkg>@<v> version`
 * as `mode` says. */
const stubNpm = (mode: 'empty' | 'offline' | 'registry' | 'warn', published: readonly string[] = []) =>
  Effect.gen(function* () {
    const dir = yield* tempDir('check-published-npm-')
    const log = path.join(dir, 'calls.log')
    const bin = path.join(dir, 'npm')
    fs.writeFileSync(bin, `#!/usr/bin/env bash\necho "$*" >> "${log}"\n${NPM_BODIES[mode](published)}\n`)
    fs.chmodSync(bin, 0o755)
    const calls = (): readonly string[] => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [])
    return { bin, calls }
  })

const run = (root: string, npmBin: string, mode = 'main') => {
  const result = spawnSync(SCRIPT, [mode], { cwd: root, encoding: 'utf8', env: { ...process.env, NPM: npmBin } })
  return { code: result.status, output: `${result.stdout}${result.stderr}` }
}

it.effect('fails a bump whose base version is not on npm, naming both versions (the 0.15.0 case)', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry', ['0.14.0'])
    const result = run(yield* repo('0.15.0', '0.15.1'), npm.bin)
    expect(result.code).toBe(1)
    expect(result.output).toContain('from 0.15.0 to 0.15.1')
    expect(result.output).toContain('@scope/pkg@0.15.0 is not on npm')
    expect(result.output).toContain('E404')
    expect(npm.calls()).toStrictEqual(['view @scope/pkg@0.15.0 version'])
  }),
)

it.effect('passes a bump whose base version is on npm', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry', ['0.13.0', '0.14.0'])
    const result = run(yield* repo('0.14.0', '0.15.0'), npm.bin)
    expect(result.code).toBe(0)
    expect(result.output).toContain('@scope/pkg@0.14.0 is on npm')
  }),
)

it.effect('skips without asking npm when the version did not change', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry')
    const result = run(yield* repo('0.15.0', '0.15.0'), npm.bin)
    expect(result.code).toBe(0)
    expect(result.output).toContain('version unchanged')
    expect(npm.calls()).toStrictEqual([])
  }),
)

it.effect('fails when npm exits 0 with empty output (older npm, missing version)', () =>
  Effect.gen(function* () {
    const result = run(yield* repo('0.15.0', '0.15.1'), (yield* stubNpm('empty')).bin)
    expect(result.code).toBe(1)
    expect(result.output).toContain('is not on npm')
  }),
)

it.effect('fails closed when npm cannot reach the registry', () =>
  Effect.gen(function* () {
    const result = run(yield* repo('0.14.0', '0.15.0'), (yield* stubNpm('offline')).bin)
    expect(result.code).toBe(1)
    expect(result.output).toContain('ENOTFOUND')
  }),
)

it.effect('skips a private package without asking npm', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry')
    const result = run(yield* repo('0.15.0', '0.15.1', ', "private": true'), npm.bin)
    expect(result.code).toBe(0)
    expect(result.output).toContain('private')
    expect(npm.calls()).toStrictEqual([])
  }),
)

it.effect('passes a real bump even when npm prints a warning on stderr', () =>
  Effect.gen(function* () {
    const result = run(yield* repo('0.14.0', '0.15.0'), (yield* stubNpm('warn', ['0.14.0'])).bin)
    expect(result.code).toBe(0)
    expect(result.output).toContain('@scope/pkg@0.14.0 is on npm')
  }),
)

it.effect('lets a downgrade (reverting an unpublished bump) through without asking npm', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry')
    const result = run(yield* repo('0.15.0', '0.14.0'), npm.bin)
    expect(result.code).toBe(0)
    expect(result.output).toContain('goes down')
    expect(npm.calls()).toStrictEqual([])
  }),
)

it.effect('treats 0.10.0 as above 0.9.0 (numeric, not lexical) and a prerelease-to-release move as a raise', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry')
    expect(run(yield* repo('0.9.0', '0.10.0'), npm.bin).code).toBe(1)
    expect(run(yield* repo('1.0.0-rc.1', '1.0.0'), npm.bin).code).toBe(1)
  }),
)

it.effect('looks up the BASE name when a PR renames and bumps the package', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry', ['0.14.0'])
    const result = run(yield* repo('0.14.0', '0.15.0', '', '@scope/renamed'), npm.bin)
    expect(result.code).toBe(0)
    expect(npm.calls()).toStrictEqual(['view @scope/pkg@0.14.0 version'])
  }),
)

/** A repo checked out at `version` with `changesets` pending under `.changeset/`
 * (plus the README changesets itself keeps there, which never counts). */
const BUMP = "---\n'@scope/pkg': patch\n---\n\nfix\n"

const releaseRepo = (
  version: string,
  changesets: readonly string[],
  extraFiles: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const root = yield* tempDir('check-published-release-')
    fs.mkdirSync(path.join(root, '.changeset'))
    fs.writeFileSync(path.join(root, '.changeset', 'README.md'), '# Changesets\n')
    for (const name of changesets) {
      fs.writeFileSync(path.join(root, '.changeset', name), BUMP)
    }
    for (const [name, content] of Object.entries(extraFiles)) {
      fs.writeFileSync(path.join(root, '.changeset', name), content)
    }
    fs.writeFileSync(path.join(root, 'package.json'), pkg(version, ''))
    runGit(root, 'init', '-q', '-b', 'main')
    return root
  })

it.effect('--pending-changesets: refuses to open a Version Packages PR over an unpublished version', () =>
  Effect.gen(function* () {
    const result = run(
      yield* releaseRepo('0.15.0', ['a.md']),
      (yield* stubNpm('registry', ['0.14.0'])).bin,
      '--pending-changesets',
    )
    expect(result.code).toBe(1)
    expect(result.output).toContain(
      '1 pending changeset(s) would open a Version Packages PR bumping @scope/pkg past 0.15.0',
    )
  }),
)

it.effect('--pending-changesets: allows it once the current version is on npm', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry', ['0.15.0'])
    const result = run(yield* releaseRepo('0.15.0', ['a.md', 'b.md']), npm.bin, '--pending-changesets')
    expect(result.code).toBe(0)
    expect(npm.calls()).toStrictEqual(['view @scope/pkg@0.15.0 version'])
  }),
)

it.effect('--pending-changesets: never blocks a publish run (no changeset pending, only the README)', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry')
    const result = run(yield* releaseRepo('0.15.0', []), npm.bin, '--pending-changesets')
    expect(result.code).toBe(0)
    expect(result.output).toContain('publishes, not bumps')
    expect(npm.calls()).toStrictEqual([])
  }),
)

// Each of these is a run changesets/action would PUBLISH on (no changeset it would
// version), so blocking it would block exactly the publish that rescues the version.
it.effect('--pending-changesets: ignores what changesets ignores, empty changesets, and pre-mode-consumed ones', () =>
  Effect.gen(function* () {
    const npm = yield* stubNpm('registry')
    const root = yield* releaseRepo('0.15.0', [], {
      '.hidden.md': BUMP,
      'AGENTS.md': BUMP,
      'CLAUDE.md': BUMP,
      'GEMINI.md': BUMP,
      'consumed.md': BUMP,
      'empty.md': '---\n---\n\nnot a release\n',
      'pre.json': '{ "mode": "pre", "tag": "rc", "changesets": ["consumed"] }\n',
      'readme.md': BUMP,
    })
    const result = run(root, npm.bin, '--pending-changesets')
    expect(result.output).toContain('no pending non-empty changeset')
    expect(result.code).toBe(0)
    expect(npm.calls()).toStrictEqual([])
  }),
)

it.effect('--pending-changesets: still counts a real changeset next to an empty one', () =>
  Effect.gen(function* () {
    const root = yield* releaseRepo('0.15.0', ['real.md'], { 'empty.md': '---\n---\n' })
    const result = run(root, (yield* stubNpm('registry')).bin, '--pending-changesets')
    expect(result.code).toBe(1)
    expect(result.output).toContain('1 pending changeset(s)')
  }),
)
