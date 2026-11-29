import { expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { describe } from 'vitest'

import { isSafelyWithinBase } from './DocsFs.ts'

// A `base` reached through a symlink — macOS's own `/var` -> `/private/var` (every
// `os.tmpdir()` path), or a symlinked checkout. Comparing a candidate's REAL path
// against the un-resolved `base` string called every in-base file an escape.
const toReal = (p: string): string => p.replace(/^\/var\//u, '/private/var/')

describe('isSafelyWithinBase() with a symlinked base', () => {
  it.effect('is true for a candidate that stays inside a base reached through a symlink', () =>
    Effect.gen(function* () {
      const dfs = { realPath: (p: string) => Effect.succeed(toReal(p)) }
      expect(yield* isSafelyWithinBase(dfs, '/var/proj/docs/a.md', '/var/proj')).toBeTruthy()
    }),
  )

  it.effect('still rejects a real escape under a base reached through a symlink', () =>
    Effect.gen(function* () {
      const dfs = {
        realPath: (p: string) => Effect.succeed(p === '/var/proj/docs/escape-link' ? '/etc/secret' : toReal(p)),
      }
      expect(yield* isSafelyWithinBase(dfs, '/var/proj/docs/escape-link', '/var/proj')).toBeFalsy()
    }),
  )

  it.effect('never resolves `base` when the candidate is already inside it (hot path: CLI base is pre-resolved)', () =>
    Effect.gen(function* () {
      const resolved: string[] = []
      const dfs = {
        realPath: (p: string) =>
          Effect.sync(() => {
            resolved.push(p)
            return p
          }),
      }
      expect(yield* isSafelyWithinBase(dfs, '/r/docs/a.md', '/r')).toBeTruthy()
      expect(resolved).toEqual(['/r/docs/a.md'])
    }),
  )

  it.effect('falls back to the base as given when the base itself cannot be resolved', () =>
    Effect.gen(function* () {
      const dfs = { realPath: (p: string) => Effect.succeed(p === '/gone' ? null : p) }
      expect(yield* isSafelyWithinBase(dfs, '/gone/docs/a.md', '/gone')).toBeTruthy()
    }),
  )

  it.effect('an unresolvable base never turns an outside real path into "inside"', () =>
    Effect.gen(function* () {
      const dfs = {
        realPath: (p: string) => Effect.succeed(p === '/gone' ? null : p === '/gone/docs/l' ? '/etc/x' : p),
      }
      expect(yield* isSafelyWithinBase(dfs, '/gone/docs/l', '/gone')).toBeFalsy()
    }),
  )

  it.effect('a base that resolves to itself is not re-checked (no second, identical comparison)', () =>
    Effect.gen(function* () {
      const dfs = { realPath: (p: string) => Effect.succeed(p === '/r/docs/l' ? '/etc/x' : p) }
      expect(yield* isSafelyWithinBase(dfs, '/r/docs/l', '/r')).toBeFalsy()
    }),
  )
})
