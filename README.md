<p align="center">
  <img src="assets/logo.svg" width="120" height="120" alt="Cairn logo">
</p>

# @sledorze/cairn

Keep your documentation summaries honest. `cairn` enforces a hierarchical,
content-hashed summary tree over any docs folder — and fails CI when a summary drifts
out of date or a link goes dead.

## The problem

Docs summaries rot. Someone edits `guide.md`, forgets to update `guide.summary.md`, and
the digest now lies. The usual fix — "regenerate summaries when the source is newer" —
compares modification times. But **git does not preserve mtimes**: after a clone or a CI
checkout, every file looks freshly written, so a time-based check silently passes on
summaries that are actually stale. The bug you meant to catch ships anyway.

`cairn` checks **content**, not clocks. The SHA-256 of the source each summary
summarizes is recorded in a hidden sidecar under `.cairn/`, mirroring your docs tree —
never inside the summary itself, so the tracking system leaves zero bytes in the docs
you write:

```
.cairn/docs/guide.summary.md.json  →  {"sha256": "3f9a…(64 hex)", "version": 1}
```

The checker recomputes the source hash and compares it to the sidecar. Mismatch means
stale, missing means missing — and it behaves identically on your laptop and in CI,
before and after a clone. Commit `.cairn/` alongside your docs; it isn't gitignored.

## Install

```sh
pnpm add -D @sledorze/cairn
```

The `cairn` CLI is fully bundled and needs nothing else. The programmatic API
(`import { ... } from '@sledorze/cairn'`) additionally needs `effect` and
`github-slugger`, declared as optional peer dependencies — install them yourself if you
use that entrypoint: `pnpm add effect github-slugger`.

The stated `effect` floor (see `peerDependencies` in `package.json`) is a **testing
boundary, not a verified compatibility one**: it's the oldest version this package's own
CI actually runs against, not necessarily the oldest one that works. A stricter package
manager (npm) enforces it as a hard `ERESOLVE` if your own `effect` is older; a looser one
(pnpm, by default) will still install and run an older version without complaint.

Whether that older version can actually fail depends on which entrypoint you use, and this
is the same split as the paragraph above: the bundled `cairn` CLI never imports `effect` at
runtime at all (confirmed by tracing its real module resolution — nothing under
`effect/**` is ever opened), so for CLI-only usage the floor genuinely can't be tested by
running it; a mismatch there is silent by construction. The programmatic API is the
opposite — it keeps its own real, unbundled `import ... from 'effect'` statements and
loads **your** installed copy at runtime (also confirmed the same way), so an incompatible
`effect` there is a live compatibility surface: it can fail at the point of use, same as
any other unmet peer dependency. That's not yet exercised by this package's own CI against
anything below the stated floor, which is the actual, narrower thing "testing boundary"
means here.

## Quick start

```sh
npx cairn check
```

The round-trip when you touch a doc:

1. **Edit** `docs/guide.md`.
2. `npx cairn check` **flags it stale** — the source hash no longer matches the
   sidecar recorded for `guide.summary.md`.
3. **Write** the updated `guide.summary.md` (and update any parent `_SUMMARY.md`).
4. **Stamp**: `npx cairn check --summaries-only --stamp` rewrites the `.cairn/`
   sidecar hashes bottom-up — your summary's content is never touched.
5. **Check** again — `npx cairn check` exits 0. Green.

You author the prose; the tool verifies and stamps. It never invents content, and it
never writes into content either.

### Upgrading cairn

Most releases add config keys and Markdown conventions (`checks.coverage.kinds`,
`refs.scope`, `cairn-refs` fenced blocks, ...), not new flags — deliberately invisible in
`--help`, so nothing routes a reader to the one place that explains what changed:
`CHANGELOG.md`, which ships in the package. `cairn check` prints a one-time notice —
`cairn 0.9.0 → 0.10.0 — see this package's own CHANGELOG.md ...` — whenever the running
version differs from the one this repo was last stamped with. It repeats on every run,
same as any other reported drift, until the next `cairn check --stamp` (any stamp mode)
records the new version and silences it.

### Commands

| Command                                                     | What it does                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| `cairn check`                                               | Check summaries + links; exit 1 on any problem                             |
| `cairn check --summaries-only`                              | Check only summary freshness                                               |
| `cairn check --links-only`                                  | Check only Markdown links                                                  |
| `cairn check --links-only --fix`                            | Auto-repair unambiguous dead links                                         |
| `cairn check --summaries-only --stamp`                      | Rewrite the `.cairn/` sidecar hash of existing summaries, bottom-up        |
| `cairn check --prune`                                       | Delete orphan summaries and orphan `.cairn/` sidecars                      |
| `cairn check --migrate-stamps`                              | Optional: same self-healing `--stamp` already does, as its own named step  |
| `cairn check --refs --stamp`                                | Opt-in: record each real reference target's content hash                   |
| `cairn check --refs`                                        | Opt-in: report references whose target content has drifted since           |
| `cairn check --prose-refs`                                  | Opt-in, safe for permanent use: flag a drifted bare-backtick file citation |
| `cairn check --report-deletions`                            | Opt-in, informational only: report a deleted doc's orphaned content        |
| `cairn init --agent claude\|copilot\|agents\|opencode\|all` | Scaffold agent guidance files                                              |

### Other flags

A handful of `check` flags don't fit the table above (they modify an existing run rather
than selecting a distinct mode):

| Flag              | What it does                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `--root <dir>`    | Add a documentation root (repeatable); merged with any positional `roots` — together they REPLACE config `roots` wholesale, not merge with it |
| `--config <path>` | Path to a config file (default: `.cairnrc.json` / `.cairnrc` / `package.json#cairn`)                                                          |
| `--threshold <n>` | Override `thresholdLines` for this run                                                                                                        |
| `--locale en\|fr` | Override `locale` for this run                                                                                                                |
| `--explain`       | Explain why each stale/missing summary reported by a plain `cairn check` is not ok                                                            |

### Link checking

A dead link is only the most obvious way a reference rots. `cairn check` (or
`--links-only`) verifies, for every relative Markdown link:

- **The path resolves** — including targets _outside_ your configured `roots`, as long as
  they stay inside the repository checkout (e.g. a doc in `docs/` linking to `../src/foo.ts`).
  Nothing outside the checkout root is ever touched, even to check existence — this bound is
  deliberate: CI runs over untrusted PR content, and an unbounded filesystem check would be
  an existence oracle.
- **The `#heading` fragment exists** — same-page (`[intro](#getting-started)`) and
  cross-file (`[intro](./guide.md#getting-started)`), slugged the same way GitHub does.
- **A `#L10`/`#L10-L20` line-fragment is in range**, for links to source files outside `roots`.

A broken heading or out-of-range line reports with the reason (`path` / `anchor` / `line`)
and, where possible, what's actually there (the target's real headings, or its real line
count) — so fixing it doesn't require opening the target file first.

`--fix` auto-repairs a broken anchor too, when it differs from a real heading (or explicit
`<a id="...">` anchor) by case alone — an unambiguous, exact match, never a fuzzy guess (a
wrong-but-similar match would confidently point the link at the WRONG heading, which is worse
than leaving it broken). Two anchors that case-collide, or no match at all, are left unchanged
and still reported.

A single unreadable file never crashes the whole run: a broken symlink or a permission-denied
subdirectory encountered while scanning is silently excluded from that scan (matching how any
other non-file entry is treated), while a scan root you explicitly configured still fails
loudly if it can't be read at all. A permission-denied doc file, specifically for
`cairn check`/`--links-only`, is reported explicitly rather than silently skipped: it's listed
by path in a new `unreadable` array on the result (also present in `--json` output) and makes
the run exit non-zero, same as a broken link would. `--summaries-only`, `--refs`, and
`--prose-refs` skip an unreadable doc without crashing too, though without that same explicit
`unreadable` reporting — for `--summaries-only` specifically, an unreadable-but-existing
summary currently reads as `missing` rather than distinctly `unreadable`.

`--json` cannot be combined with `--stamp`, `--migrate-stamps`, `--report-deletions`,
`--refs`, `--prose-refs`, `checks.coverage`, `checks.docCoverage`, `checks.freshness`, or
`checks.storyMapTiers` — each rejects the combination with its own explicit (JSON-shaped)
error rather than silently ignoring `--json` or one of the other flags.

`cairn check --refs` is a separate, **opt-in** signal, off by default and not part of the
`path`/`anchor`/`line` checks above: it tracks the _content_ of what a link points to, not
just whether the link resolves. `--refs --stamp` records a hash of every reference target;
a later `--refs` run reports any that changed since — "this doc's claim about that file may
be stale," distinct from a broken link (the link still resolves; what it once meant may not
still hold). Still v1/experimental (whole-file hashing only — a one-line unrelated change to
a large target file is reported the same as a change to the exact part being referenced).

Some claims have no `[text](path)` link to make in the first place — "the published tarball
ships these files" isn't naturally a hyperlink to `package.json`. A ` ```cairn-refs ``` `
fenced block declares extra targets for `--refs`/`--stamp` to track alongside a doc's real
links, one path (optionally `path#anchor`) per line:

````markdown
```cairn-refs
../package.json
```
````

Tracked exactly like a real link's target — same hash, same drift report, same `--stamp`.

A target that's whole-file-hashed can be noisy: a doc that merely mentions a large or
frequently-churned file fails `--refs` on every unrelated edit to it. `refs.scope` (config
only, no CLI flag) exempts specific globs from hashing entirely:

```json
{
  "refs": {
    "scope": [{ "glob": "src/generated/**", "unit": "ignore" }]
  }
}
```

First matching glob (array order) decides a target's `unit`; no match keeps the default,
`"whole-file"`. `"ignore"` means that target is never read or hashed at all — edits to it
never register as drift. Absent by default, same as `--refs` itself.

A "possibly stale reference" report line only ever says WHAT changed, not why it matters —
identical wording whether a doc cites a security-sensitive file or an unrelated one. If
`checks.coverage.kinds` is also configured, `--refs` reuses each kind's own `description`
(already required for coverage reporting) as review context, on BOTH sides of a citation —
the citing doc's kind and, when the target is itself a `.md` file, the target's kind too:

```
⚠️  1 possibly stale reference(s):
Re-read whether each claim still holds (code or other non-doc target, or a doc its kind flags) (1):
  docs/spec/checkout.md
    [kind] States a behavioral contract for checkout.
    ~ ../perf/budget.md (a1b2c3d4 → e5f6a7b8)
      [target kind] Perf-critical; re-benchmark before accepting drift.
```

The report lists the references that need a real re-read first — a changed code (or other
non-doc) target, or a doc target whose kind carries guidance, as above — then, under "Linked
docs changed: usually a skim, then re-stamp", changed `.md`/`.mdx`/`.markdown` targets with no
such guidance, where the change is usually just that doc's own prose being edited.

No new config surface — reuses `checks.coverage.kinds`' existing, already-mandatory field.
Absent when `checks.coverage` isn't configured (the common case), same as every other
opt-in-widening feature here — and when it's absent, a real stale-reference report ends with
a one-time tip naming this feature, so its existence isn't only discoverable by having
already read this section.

### Prose file citations: `--prose-refs`

Docs often cite a source file inline in backticks, with no `[text](path)` syntax at all — e.g.
"see `` `src/services/auth.ts` `` for the implementation." Neither the link checker above nor
anything else notices when that file moves or is renamed; the citation just quietly goes stale.

`cairn check --prose-refs` is a separate, **opt-in** check — not folded into the default
`checks.links` gate, since it targets a different citation style (backticks, no `[text](path)`
syntax). It is **not** a one-time migration step, though: a citation that still resolves is
**always silent** — no noise on ordinary prose, full stop — so a consuming repo can safely
wire `--prose-refs` into its own permanent, ongoing gate (CI, a pre-commit hook, whatever
already runs `checks.links`), not just a one-off migration pass (issue #105). Only a citation
that has genuinely drifted (moved, renamed, or deleted) is reported, and the message doesn't
just say "broken" — it names the exact Markdown link syntax that would make the reference
structurally checkable going forward:

```
✗ `src/services/gone.ts` (no longer resolves) → consider a link: [`src/services/gone.ts`](../src/services/gone.ts)
```

Candidates are read rooted at the repository checkout root (like `src/services/auth.ts`, not
relative to the doc's own directory), bounded by the same checkout-root security guarantee as
the link checker above — nothing outside it is ever touched, even to check existence. Common
non-references are filtered out automatically: bare words with no path segment
(`package.json`, `.env`), glob/template-shaped strings, `./`/`../`-relative text (a different
addressing convention, not a "rooted" citation), bare directory mentions (`core/`), and
anything whose first path segment doesn't resolve to something real at all (e.g. an
npm-import-style string like `effect/Schema`) — verified by running this check against cairn's
own real docs, not just synthetic examples. Fenced code examples are never scanned, only inline
`` `code spans` `` in prose.

### Deleted content: `--report-deletions`

Link-completeness and content hashing both assume tracked content **persists** — nothing
notices content that **vanishes**. Deleting a doc on the correct belief that it's pure
duplication can still take one heading or outbound reference with it that existed nowhere
else, and every other check stays green afterward: the tree got smaller, the hashes
re-stamped, the delta simply gone (issue #106).

`cairn check --report-deletions` compares the current working tree against a git ref
(`--deletions-since`, default `HEAD`) and, for every in-scope doc that's disappeared since
then, reports which of its headings and outbound link targets appear in **no** remaining
doc:

```
⚠️  1 deleted doc(s) took content with them, found nowhere else:
  docs/conventions.md
    heading nowhere else: ### Opt-in checks
```

Comparing against `HEAD` (the default) catches an uncommitted `rm`, suited to a pre-commit
hook; comparing against a PR's base branch (e.g. `--deletions-since origin/main`) in CI
catches every deletion the PR itself introduces, including ones already committed — the
actual reported scenario ("deleted a doc, only noticed hours later"). A bare run with
nothing deleted since the compared ref (the common case right after a fresh clone) says so
plainly rather than printing an unqualified ✅ that would misleadingly imply verification
happened:

```
ℹ️  Nothing deleted since the compared ref — nothing to check. Pass --deletions-since <ref>
    (e.g. a PR base branch) to check deletions already committed on this branch.
```

Needs a real git repository; a deleted doc whose content can't be recovered at that ref
(staged but never committed, or a genuinely corrupt git object) is never silently absorbed
— it's named explicitly, matching the link checker's own `unreadable` precedent:

```
⚠️  1 deleted doc(s) could not be read back at the ref (possibly corrupt) — not checked:
  docs/old.md
```

**CI note:** `--deletions-since origin/main` needs that ref to actually be fetched — a
default `actions/checkout` (`fetch-depth: 1`) won't have it, and the failure is reported as
`--report-deletions skipped: fatal: bad revision 'origin/main'` (never "git unavailable,"
even though the wording is superficially similar — git is fine, the ref just isn't there).
Use `fetch-depth: 0`, or `git fetch origin main` before running `cairn check`.

`--report-deletions` deliberately never inspects a summary's own content (`.summary.md`/
`_SUMMARY.md`) — a deleted summary's ABSENCE is `--summaries-only`'s own orphan-stamp
detection to catch; this check is scoped to source docs, the same way link-completeness is.
A hand-authored aside living only inside a `.summary.md` is a known, permanent blind spot.

**Informational only, by design — never affects the exit code.** Deleting genuinely
redundant documentation is a good thing that should stay cheap; this is a report to make a
lossy deletion visible, not a blocking verdict.

### Structural coverage/orphans: `checks.coverage`

For docs beyond code reference (PRDs, feature specs, requirements, decision logs): a green
`cairn check` today says every summary is fresh and every link resolves — it says nothing
about whether the docs are actually _related_ the way they need to be. A repo can have 40
feature docs and 12 decision docs, zero links between them, and still be fully green.
"Reachability is not coverage."

`checks.coverage` is a separate, **opt-in** structural check — a config OBJECT under
`checks.coverage` is the opt-in, there's no `--coverage` flag (its `kinds`/`rules` have no
CLI equivalent to express them with). `checks.coverage: false` is the explicit way to opt
back OUT — most useful to re-disable it in a config that `extends` a preset which enables
it, the same escape hatch `checks.links`/`checks.summaries` already have via their own
booleans. Declare doc **kinds** by path glob, and **rules** — every doc of one kind must
link somewhere to a doc of another:

```json
"roots": ["docs", "product"],
"checks": {
  "coverage": {
    "kinds": [
      { "id": "feature", "select": { "by": "path", "glob": "**/product/features/**" } },
      { "id": "decision", "select": { "by": "path", "glob": "**/docs/adr/**" } }
    ],
    "rules": [{ "from": "feature", "to": "decision" }],
    "exempt": ["**/product/features/templates/**"]
  }
}
```

Each rule can also carry its own `description` — required whenever `name` is set, optional
otherwise — printed as guidance in the report (`✗ no link ("grounded_by") to a "spikes"-kind
doc ... A cost/feasibility/risk claim must cite the spike backing it — ...`). `checks.coverage`
only ever confirms a link EXISTS; it can never judge whether the linked content is any good, so
a report with at least one `description` shown always carries one shared, automatic disclaimer
saying so — write your own `description` to spend its words on something that disclaimer
doesn't already say. Two things make a `description` actually useful instead of restating the
obvious:

- **State which direction the dependency runs** — which doc is making a claim, and which doc is
  its evidence — not just "link A to B." "Cite the spike backing this" alone leaves the reader
  to work out which side is the claim and which is the proof; "this claim must cite the spike
  backing it — direction runs FROM the claim TO its evidence" doesn't.
- **Name ONE concrete, relationship-specific way the link could be technically present but
  hollow** — not a generic "make sure it's good," which fits every rule and therefore teaches
  nothing about any of them. A link satisfying `implementation-details` → `spikes` (`builds_on`)
  is hollow if the cited spike tested a different primitive than the one actually being built on
  — a failure mode specific to THAT relationship, not a universal one.

Before/after, from this repo's own rules (`.cairnrc.json`): before, `"A cost/feasibility/risk
claim needs real evidence — cite the spike that backs it."` — states the obligation, not the
direction or a concrete hollow-link scenario. After, `"A cost/feasibility/risk claim in
solution-space.md must cite the spike backing it — direction runs FROM the claim TO its
evidence. Citing a spike that tested a different primitive, or one cited elsewhere in the
package but unrelated to THIS claim, satisfies the link while proving nothing."` — same
obligation, now with both. See `docs/design/CONVENTION.md`'s "Writing a good `description`"
section for the full brief, including a second worked example and the two failure modes it
replaced.

**`--changed <path...>`** (repeatable, relative-to-cwd or absolute) scopes `checks.coverage`'s
output to just the rule edges touching those paths — as a rule's own `from` doc, or as a doc
some other rule's edge resolved to (a `satisfiedBy` target) — and prints each matching rule's
own `description` as guidance instead of the full corpus report: "if this file changed, here's
what a reviewer should re-check, and why." Useful for AI-review tooling that already knows
which files a diff touched and wants targeted guidance rather than the whole coverage report.
Has no effect on any other check, or when `checks.coverage` isn't configured at all.

The exit code stays corpus-wide even when `--changed` is used — it never narrows to just the
scoped edges, so a real problem in a file you didn't touch still fails the build, exactly like
running without `--changed`. Every cause of that non-zero exit is disclosed by the scoped
report itself, one of two ways: an unsatisfied rule that's IN scope is printed directly, marked
"NOT satisfied"; anything not shown there — an unsatisfied rule outside scope, or any orphan doc
at all (an orphan is a per-doc fact this report never renders, scoped or not) — is counted in an
explicit "N other coverage issue(s) not shown above" line — deliberately scope-neutral wording,
since an orphan's own path can itself be one of the changed paths, so a location claim like
"outside the changed path(s)" would sometimes be false. Rerun without `--changed` to see the
full report.

A kind's `select` can also classify by frontmatter instead of path: `{ "by": "frontmatter",
"field": "status", "equals": "accepted" }` matches a doc whose leading YAML frontmatter has
`status: accepted` — useful when a real structural distinction (e.g. an ADR's `proposed` vs
`accepted` status) can't be expressed by path glob alone, because every instance lives under
the same directory. Reads only a flat, top-level `key: value` frontmatter block (no nested
YAML); a doc with no frontmatter, or missing the field, simply doesn't match — never a
decode error. A doc can match kinds from both selector variants at once.

A kind's glob only classifies docs cairn already scans — it does **not** implicitly extend
`roots` (default `["docs"]`). If your feature docs live under `product/` and `roots` doesn't
include it, `checks.coverage` checks zero of them. Make sure every kind's glob falls inside a
configured root, as the example above does by adding `"product"`.

A kind's `select.glob` and `exempt` are matched against the doc's real, **absolute**
filesystem path, never a path relative to `roots` or the repo root. A leading `**/`
(matching any prefix, including none) is what makes a glob like
`"**/product/features/**"` match regardless of exactly where the repo checkout lives on
disk. Omitting it silently matches nothing, ever — no error, just a doc that's forever
`unmatched`.

`ignore` is more forgiving (closing issue #102): a pattern is matched against BOTH the
doc's absolute path (so a `**/`-prefixed pattern, or one that happens to be the absolute
path, keeps working exactly as above) AND its path relative to whichever configured root
contains it — so a plain, unprefixed pattern like `"node_modules/**"` or `"docs/SKIP.md"`
(the form anyone actually writes) also works, without needing the `**/` prefix.

Three report classes, all file-level (a violation is an absence — there's no specific line to
point at) except the third, which is a warning about the config itself:

- **missing coverage** — a `feature` doc with no outbound link to any `decision` doc.
- **orphan** — a `decision` doc (a kind that's actually supposed to be linked TO, per some
  rule's `to` side) with zero inbound references from _anywhere_ in the scanned corpus. A
  kind that only ever _initiates_ relations (like `feature` here) is never itself checked
  for orphan status — nothing expects anything to link back to a feature.
- **unmatched kind** (⚠️, never fails the build) — a declared kind that matched zero scanned
  docs, e.g. because its glob falls outside `roots` or is simply mistyped. Without this, that
  mistake is invisible: `"✅ Coverage OK (0 doc(s) checked)"` looks identical to genuine
  success. Non-fatal because a kind can legitimately have zero docs yet (mid-rollout) — it's
  a hint to check your config, not a rule violation.

`exempt` (globs) opts a doc out of both missing-coverage and orphan reporting entirely — not
orphan status alone, so an intentionally unlinked template doc isn't flagged for lacking
outbound links either. The same escape hatch Sphinx's `:orphan:` marker and MkDocs'
`not_in_nav` needed to keep their own equivalent checks tolerable in practice.

Two rules can share the same `kinds` pair but mean different things — e.g. a spec both
`implements` a decision and is `verified_by` one. Give each an optional `name` to keep them
distinct obligations (both checked, both reported separately); two rules on the same pair
with no name, or the same name, are treated as one:

```json
"rules": [
  { "from": "spec", "to": "decision", "name": "implements" },
  { "from": "spec", "to": "decision", "name": "verified_by" }
]
```

Every rule's `from`/`to` must name a kind id declared in `kinds` — config decode rejects a
typo (e.g. `"decisionn"`) up front, rather than silently, permanently reporting every
`from`-kind doc as missing coverage because nothing could ever satisfy it.

A rule also has an optional `via`, naming _how_ it's satisfied — `{ "by": "link" }` (a direct
outbound reference) is both the only implemented value and the implicit default when `via` is
omitted, so existing configs need no change. It exists so a future requirement type (a
minimum link count, a required backlink, a heading-scoped reference) is a new `by` value, not
a breaking change to every rule already written:

```json
{ "from": "feature", "to": "decision", "via": { "by": "link" } }
```

Reuses the same link-extraction the checks above already do — **no new Markdown syntax to
author**, just the links you'd write anyway. Current scope, deliberately: classification is
path-glob only (no frontmatter-based kind selector yet), and coverage is checked by a
direct link only — a chain `feature → decision → spec` does **not** by itself satisfy a
direct `feature → spec` rule (matches how requirements-traceability tooling treats a trace
link: real evidence, not an inference).

A rule's `to` can also be `{ "external": "path" }` instead of a declared kind id —
doc→code reference resolution: the rule is satisfied by a link resolving to a real FILE on
disk (source code, a test, anything), not to another scanned/kind-classified doc:

```json
"rules": [{ "from": "spec", "to": { "external": "path" }, "name": "verified_by" }]
```

Unlike a kind-based `to`, `{ "external": "path" }` names no kind at all, so it's never
eligible for orphan reporting — nothing about a real file existing implies anything should
link back to it. A `spec` doc with zero outbound links still reports missing coverage even
though plain dead-link checking has nothing to flag (there's no link to check in the first
place) — this is the check that catches "cited nothing," not just "cited something broken."

A rule's `to` can also be `{ "external": "url", "pattern": "..." }` — satisfied by a link
whose raw href CONTAINS `pattern` (a plain substring match, not a regex/glob), for requiring
a link to something outside the repo entirely (e.g. a GitHub issue):

```json
"rules": [
  { "from": "problem-space", "to": { "external": "url", "pattern": "https://github.com/OWNER/REPO/issues/" }, "name": "traces_to" }
]
```

Same orphan-exemption as `{ "external": "path" }` above (names no kind, never orphan-
checkable) — but no filesystem IO at all: the match is purely against the link text already
extracted from the doc.

**A different real use of the same mechanism**: `checks.coverage`'s `kinds`/`rules` aren't
only for doc→doc traceability — they can enforce that a directory of related docs has a
required SHAPE (e.g. "every design package must have a problem-space doc, a solution-space
doc, ..."). This repo dogfoods exactly that for its own `docs/design/` packages — see
`docs/design/CONVENTION.md` (in the source repo) for the worked example, a real
falsification, and an honestly-documented limitation, with a copy-pasteable config block.

### Source-tree documentation coverage: `checks.docCoverage`

`checks.coverage` (above) only ever asks doc→doc questions — "does a doc of kind X link
to a doc of kind Y." It has nothing to say about the other direction that matters just as
much: is this **source file** documented anywhere at all? A repo can be fully green on
every check above and still have entire modules nobody wrote a word about.

`checks.docCoverage` closes that gap — **without generating a markdown file per source
file** (that idea was considered and rejected: it doesn't scale, and it isn't what
"documented" means in practice). Instead, it checks whether some doc that **already
exists** already links to the source file:

```json
"checks": {
  "docCoverage": {
    "sources": ["src/**/*.ts"],
    "coveredBy": [
      { "glob": "docs/architecture/**", "kind": "architecture" },
      { "glob": "docs/adr/**", "kind": "adr" }
    ],
    "exempt": ["src/**/*.test.ts", "src/generated/**"]
  }
}
```

- **`sources`** — globs for the source files that must be covered.
- **`coveredBy`** — one or more **named groups**, each a glob over doc files whose direct
  outbound links count as covering a source file. A source file can legitimately be
  documented from more than one kind of doc (an architecture doc, an ADR, a README) —
  coverage is satisfied by a link from **any one** of the listed groups, not all of them.
  `kind` exists purely for report clarity ("`src/x.ts` is covered by neither
  `architecture` nor `adr`"), not to impose a separate obligation per kind.
- **`exempt`** — globs for source files that are never reported, regardless of coverage
  (generated code, test files, anything intentionally undocumented).

Like `checks.coverage`, this is opt-in via mere presence in config (no CLI flag — its
globs have no CLI equivalent to express them with), and `checks.docCoverage: false` is the
explicit way to re-disable it when inherited from an `extends` preset. Direct links only —
a citation chain through an intermediate doc does not count, matching `checks.coverage`'s
own non-transitive rule (a doc in `coveredBy` must link to the source file itself, not to
another doc that happens to link to it). A `coveredBy` group whose glob matches zero real
doc files is reported as a non-fatal ⚠️ warning (likely a typo), the same
`unmatchedKinds` safety net `checks.coverage` already has.

### Doc staleness: `checks.freshness`

`checks.coverage`/`checks.docCoverage` (above) both ask **relational** questions — does a
doc link to the right other doc or source file. Neither asks a **temporal** one: is this
doc's content actually still current, regardless of what it links to? A doc can pass every
relational check above and still describe a system that moved on months ago.

`checks.freshness` closes that gap using git's own history — **not filesystem mtime**,
which resets to checkout time on every fresh clone/CI run and would make every doc look
brand-new the moment CI runs:

```json
"checks": {
  "freshness": {
    "rules": [
      { "glob": "docs/adr/**", "maxAgeDays": 365 },
      { "glob": "docs/**", "maxAgeDays": 90 }
    ]
  }
}
```

- **`rules`** — an ordered list of `{ glob, maxAgeDays }` pairs. The **first** rule (in
  declared order) whose glob matches a doc's path wins; a doc matching no rule is skipped
  entirely.
- **`maxAgeDays`** — a doc whose most recent git commit touching it is older than this many
  days is reported stale. A doc with no commit history yet (nothing committed, or git
  itself unavailable) is silently excluded — never reported stale or fresh, since there's
  nothing yet to measure an age from.

Like `checks.coverage`/`checks.docCoverage`, this is opt-in via mere presence in config (no
CLI flag — its `rules` have no CLI equivalent to express them with), and
`checks.freshness: false` is the explicit way to re-disable it when inherited from an
`extends` preset. It's deliberately its own minimal check rather than a `checks.coverage`
rule field — freshness is a per-doc, temporal question ("how old is this"), not the
relational, doc-to-doc question every `checks.coverage` rule asks.

### Story-map walking-skeleton invariant: `checks.storyMapTiers`

This repo's own `docs/design/*/story-map.md` convention (see
[`docs/design/CONVENTION.md`](docs/design/CONVENTION.md)) traces a backbone workflow, left
to right, and tags some cards under each backbone step `(Must)`, `(Should)`, or `(Could)`
(MoSCoW). Concatenating the single `(Must)`-tagged card at each step, in order, IS the
walking skeleton — the smallest slice that's shippable and actually fixes the reported
pain. That invariant can silently drift: a step can end up with zero `(Must)` cards
(nothing named essential) or several (no single thinnest slice, just an unprioritized
pile), with nothing catching it — found for real auditing this repo's own three
story-maps, all three of which claimed a marked walking-skeleton card existed and none of
which actually had one.

`checks.storyMapTiers` closes that gap:

```json
"checks": {
  "storyMapTiers": {
    "globs": ["docs/design/*/story-map.md"]
  }
}
```

- **`globs`** — which docs to check. Each must have a `## Cards, by backbone step` section
  with `### N. <title>` backbone-step headings under it (this repo's own story-map shape);
  a matched doc without that section is simply not censused (nothing to check), not an
  error.

For each backbone-step heading, this counts `(Must)` tags anywhere in that step's own card
text and reports any step whose count isn't exactly 1. Opt-in via mere presence in config
(no CLI flag — `globs` has no CLI equivalent to express it with), and
`checks.storyMapTiers: false` is the explicit way to re-disable it when inherited from an
`extends` preset. Deliberately narrow, intra-document structural census — not a general
predicate/comparison engine (that idea, for a much harder general problem, was considered
and declined in `docs/design/137-typed-relations/roadmap.md`'s own Release 0): no
code-target resolution, no cross-file comparison, just counting a tag within one doc's own
text.

### Upgrading from an older cairn

**If you're upgrading past `0.3.0`**: link checking got stricter. Anchors and links outside
`roots` were previously accepted unconditionally, whether or not they actually resolved —
`cairn` simply never looked. If `cairn check` newly fails after upgrading, the links it's
flagging were already broken; nothing about your docs changed, only the tool's ability to
notice did. Fix the flagged link/anchor, or, if a genuine false positive (e.g. a symbol-level
anchor like `x.ts#someExport` — deliberately never checked, see the source's own scenario
notes), please open an issue.

Nothing to look up for the summary/stamp side. If a summary still carries the old in-content
`<!-- source-sha256: ... -->` comment, the ordinary `--stamp` command strips it and
writes the `.cairn/` sidecar in the same run — automatically, every time. There is no
separate migration step to discover: whatever `stampCommand` your repo already runs
already handles it. `--migrate-stamps` exists only as an optional, explicitly-named
alias for the same behavior, for anyone who wants the cleanup reported as its own step.

**If you're upgrading past `0.4.0`**: `cairn check --fix` now also auto-repairs a broken
heading anchor (same-page and cross-file), not just a broken path — see "Broken-link
auto-repair" above. This is a behavior change on the **existing** `--fix` flag, not a new
opt-in one: if you already run `--fix` unattended in CI or a pre-commit hook expecting it to
touch only link paths, it may now also rewrite an anchor fragment it can unambiguously
match by case. The repair is narrow (exact case-insensitive match only, never fuzzy; an
ambiguous or unmatched anchor is left alone and still reported), but review the diff on your
first post-upgrade `--fix` run if that distinction matters to you.

**If you're upgrading past `0.6.x`**: a `roots` entry that can only legitimately resolve
inside your project (no `..` segment anywhere and not an absolute path — e.g. the default
`"docs"`) now fails loudly if it turns out to resolve via a **symlink pointing outside the
project directory**, instead of silently scanning whatever the symlink points at. This closes
a real security gap (a PR could otherwise replace a configured root with a symlink to reach
content outside the repo) but is also a stricter check: if this happens after upgrading,
either the directory really was unexpectedly replaced by a symlink (investigate before doing
anything else), or you're intentionally symlinking a root somewhere else on purpose — in which
case, express that with a `..`-relative or absolute `roots` entry instead (e.g.
`roots: ["../shared-docs"]`), which is unaffected and always has been.

## The two summary kinds

**File summaries** — every Markdown file longer than the threshold (default 30 lines) gets
a sibling `X.summary.md`: a fast-to-read digest of the **current** content of `X.md`.
Front-load the thesis and the numbers; a reader should get the gist in ~10 seconds.

**Directory summaries** — every directory in scope gets a `_SUMMARY.md` that acts as a map.
It aggregates its direct docs (each doc's `.summary.md` if the doc is big, else the doc
itself) plus the `_SUMMARY.md` of each direct sub-directory, and it links to **every**
direct child file and sub-directory (the link-completeness rule).

### Why bottom-up

A directory summary's hash is computed over a manifest of its children's hashes — a Merkle
tree. So summaries must be (re)written and stamped **leaves-first**: file summaries, then
directories deepest-first, then stamp. Stamp top-down and parents capture stale child
hashes. The `--stamp` command walks the tree in the right order for you.

## Configuration

Drop a `.cairnrc.json` at the repo root (`cairn init` scaffolds one for you):

```json
{
  "$schema": "./node_modules/@sledorze/cairn/schema/cairn.schema.json",
  "roots": ["docs/**"],
  "thresholdLines": 30,
  "naming": {
    "dirSummary": "_SUMMARY.md",
    "fileSummarySuffix": ".summary.md"
  },
  "checks": { "summaries": true, "links": true },
  "requireDirSummaries": true,
  "ignore": ["**/node_modules/**"],
  "stampCommand": "npx cairn check --summaries-only --stamp",
  "locale": "en"
}
```

| Key                        | Meaning                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `$schema`                  | JSON Schema URL for editor autocomplete/validation. Ignored by cairn.                                                                                                                                                                                                                                                                                                                |
| `extends`                  | One or more config files to inherit from (see below)                                                                                                                                                                                                                                                                                                                                 |
| `roots`                    | Documentation roots to scan (array; globs allowed). Default `docs/`                                                                                                                                                                                                                                                                                                                  |
| `thresholdLines`           | Line count above which a file needs a `.summary.md`. Non-negative integer. Default `30`                                                                                                                                                                                                                                                                                              |
| `naming.dirSummary`        | Directory summary filename. Default `_SUMMARY.md`                                                                                                                                                                                                                                                                                                                                    |
| `naming.fileSummarySuffix` | Suffix for file summaries. Default `.summary.md`                                                                                                                                                                                                                                                                                                                                     |
| `checks.summaries`         | Enable summary freshness checking                                                                                                                                                                                                                                                                                                                                                    |
| `checks.links`             | Enable Markdown link checking                                                                                                                                                                                                                                                                                                                                                        |
| `checks.coverage`          | Opt-in structural coverage/orphan check (see below). Absent by default — a config object enables it, `false` re-disables it (e.g. overriding an `extends` preset), no CLI flag                                                                                                                                                                                                       |
| `checks.docCoverage`       | Opt-in source-tree documentation coverage check (see below). Absent by default — a config object enables it, `false` re-disables it (e.g. overriding an `extends` preset), no CLI flag                                                                                                                                                                                               |
| `checks.freshness`         | Opt-in git-history-based doc staleness check (see below). Absent by default — a config object enables it, `false` re-disables it (e.g. overriding an `extends` preset), no CLI flag                                                                                                                                                                                                  |
| `checks.storyMapTiers`     | Opt-in story-map walking-skeleton invariant check (see below). Absent by default — a config object enables it, `false` re-disables it (e.g. overriding an `extends` preset), no CLI flag                                                                                                                                                                                             |
| `requireDirSummaries`      | Require a `_SUMMARY.md` in every in-scope directory                                                                                                                                                                                                                                                                                                                                  |
| `ignore`                   | Globs to exclude from scanning, matched against both the absolute path and the path relative to its containing root (issue #102) — a directory-shaped match is pruned before it's ever walked, not just filtered out afterward (issue #63). `.gitignore` is also consulted automatically for the same directory-level pruning, with no config needed, regardless of `onlyGitTracked` |
| `onlyGitTracked`           | Restrict scanning to `git ls-files`-tracked/staged paths (CI parity). Default `false`                                                                                                                                                                                                                                                                                                |
| `refs.scope`               | Tuning for `--refs` (see above): per-glob hashing granularity, `[{ glob, unit: "whole-file" \| "ignore" }]`. First match (array order) wins; no match keeps `"whole-file"`. Absent by default — `--refs` itself stays a CLI-flag opt-in, this only tunes it                                                                                                                          |
| `stampCommand`             | Command agents should run to stamp hashes. Conventionally scoped to summary freshness (e.g. `--summaries-only`) — see `refsStampCommand` for the separate `--refs` command                                                                                                                                                                                                           |
| `refsStampCommand`         | Command agents should run to re-stamp reference hashes after `--refs` reports drift (shown in that report's own "Fix:" hint). Default `npx cairn check --refs --stamp`. Deliberately separate from `stampCommand`, which does not stamp refs                                                                                                                                         |
| `locale`                   | Prose locale for generated guidance: `en` or `fr`                                                                                                                                                                                                                                                                                                                                    |

Config is validated strictly (via `effect/Schema`): an **unknown key or a wrong-typed
value fails loudly** with a file-scoped, actionable error, instead of being silently
ignored. A typo like `"thresholdLins"` is a bug you want caught, not a setting that
quietly reverts to the default.

### CI parity: `onlyGitTracked`

`cairn check` normally scans whatever matches `roots`/`ignore` **on disk**, regardless of
git state — so a local run can see files a fresh CI checkout never would (an in-progress,
not-yet-`git add`-ed doc), or resolve a link against a target file that only exists
locally. Set `"onlyGitTracked": true` to restrict both the doc-scanning universe AND
link-target existence checks to `git ls-files`' tracked-or-staged set (the index, not
just the last commit) — an untracked doc is skipped entirely (no "missing summary"), and
a link to an untracked file reports broken even if the file is sitting right there on
disk, matching exactly what CI would see. Default `false` (unchanged, glob-only
behavior); when enabled, a missing/unavailable `git` binary is a hard error, never a
silent fallback to "check everything" or "check nothing."

### Sharing config with `extends`

A `.cairnrc.json` (or any file it extends) can inherit from one or more base presets:

```json
{ "extends": "./base.cairnrc.json", "thresholdLines": 50 }
```

`extends` accepts a single path or an array; presets are applied first (in order), then
the extending file's own fields win. Use it to share a base config across packages in a
monorepo, or to publish an org-wide preset as its own package.

### Editor autocomplete

The `$schema` key (scaffolded by `cairn init`, generated from the same schema that
validates your config — see `schema/cairn.schema.json`) gives editors that understand
JSON Schema (VS Code, JetBrains, coc-json) inline docs, autocomplete, and a squiggle on
an invalid key — before you even run `cairn check`.

## Multi-agent guidance

```sh
npx cairn init --agent all
```

`init` scaffolds the convention into whatever coding agents you use, so they follow it
automatically:

- **`.claude/rules/*.md`** — a path-scoped Claude rule (`paths:` frontmatter) loaded when an
  agent touches your docs.
- **`CLAUDE.md`** — an `@AGENTS.md` import, upserted at the repo root. Claude Code
  auto-loads `CLAUDE.md` at session start but never reads `AGENTS.md` on its own; without
  this pointer the block below is invisible to it.
- **`.github/instructions/*.instructions.md`** — GitHub Copilot instructions with an
  `applyTo:` glob.
- **`AGENTS.md`** — a block appended to the repo-wide agent guide.
- **`SKILL.md`** — the on-demand methodology for _writing good summaries_.

Pass `--agent claude`, `--agent copilot`, `--agent agents` (writes only the cross-tool
`AGENTS.md` block above — `--agent opencode` is an alias for this, since OpenCode and Codex
read `AGENTS.md` natively and need no tool-specific file), or `--agent all`.

## CI usage

Run the check as a required status. It is fast and clone-safe by design:

```yaml
- run: pnpm add -D @sledorze/cairn
- run: npx cairn check
```

A missing, stale, or broken summary exits non-zero and blocks the merge. Because freshness
is content-hashed rather than mtime-based, the result is identical to what you saw locally —
no false greens after checkout.

### `.cairn/` in git: diff noise and merge conflicts

`.cairn/` holds one small JSON file per summary, all written by the tool, never by hand. Two
lines keep them out of the way:

```gitignore
# .prettierignore — your formatter has nothing to fix in them, and cairn reads values, not formatting
.cairn/
```

```gitattributes
# .gitattributes — GitHub collapses these in pull-request diffs by default
.cairn/** linguist-generated=true
```

**A merge conflict in a `.cairn/` file: don't hand-merge the hashes, regenerate them.**
Neither side's hash describes the merged tree, and a stamp rewrites every sidecar anyway,
conflicted or not, so there's no side to pick:

1. Resolve any conflicts in the docs and summaries themselves (`.md` files) by hand, like any
   other prose, and `git add` them.
2. Review each summary the conflict touched against BOTH sides' doc changes, and fix its
   text. This is the step nothing can check for you: a sidecar hashes a summary's _inputs_
   (its source doc, or its children), never the summary's own text. A summary that still
   describes only one side can be stamped green, and a bad resolution can even pass
   `cairn check` without a re-stamp, when the merged inputs happen to match one side's.
3. Run your stamp command, `stampCommand` in `.cairnrc.json` (by default
   `cairn check --summaries-only --stamp`; keep any formatter step it runs first). If you
   track references, run `cairn check --refs --stamp` too (`refsStampCommand`) — plain `cairn check` never
   reads `.cairn/refs/**`. If a doc was deleted on either side, run `cairn check --prune` for
   any sidecar it left behind.
4. Run `cairn check`, then `git add .cairn/` (it stages rewritten and deleted sidecars alike),
   and finish the merge or rebase.

## Credits

Built on [Effect](https://effect.website).
