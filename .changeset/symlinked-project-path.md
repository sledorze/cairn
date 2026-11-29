---
'@sledorze/cairn': patch
---

Fix symlinked docs being silently left out of the scan when a documentation root's path goes through a symlink. Two common cases: a relative root that is itself a symlink inside the project (e.g. `docs` → `realdocs`), and an absolute root under `/tmp/...` on macOS (where `/tmp` → `/private/tmp`), where links to those docs were also reported dead. The containment check compared each symlinked doc's resolved path against the root as given, so every in-root symlinked doc counted as "outside every root". Real escapes (a symlink whose target is genuinely outside the root) are still excluded.

For programmatic callers of the exported API, `expandRoots` / `loadConfig` and `isSafelyWithinBase` likewise no longer reject in-project paths when the `cwd` / `base` they are given is itself reached through a symlink (e.g. an `os.tmpdir()` path on macOS). A plain `cd` into a symlinked directory was never affected, since the CLI's own `process.cwd()` is already resolved.

**Can flip a passing run to failing:** a symlinked doc that was previously left out of the scan is now checked. Anything wrong inside it is now reported, and the parent directory's `_SUMMARY.md` (which now has one more child to aggregate and link to) goes stale until re-stamped. Re-run your stamp command after upgrading if you use symlinked docs or symlinked roots.
