// Pure, IO-free helpers for the "big files carry a fresher .summary.md" rule.
// Convention: a Markdown file of more than `thresholdLines` lines must have a
// sibling `X<suffix>` (default `X.summary.md`) that reflects the CURRENT content
// of `X.md` — a faster-to-read version kept in sync.
//
// Freshness is enforced by a content hash, NOT by filesystem mtime: git does not
// preserve mtimes, so after a clone/checkout (e.g. in CI) every file shares the
// same timestamp and a time-based check silently passes on stale summaries.
// The recorded hash lives in a hidden `.cairn/**` sidecar (StampStore.ts), never
// inside the summary's own content — the checker recomputes the source hash and
// flags any mismatch against whatever the sidecar last recorded. Deterministic
// and clone-independent. `extractSourceHash`/`withSourceHash`/`HASH_RE` below
// recognise the OLD in-content `<!-- source-sha256: ... -->` form; they're kept
// only for `stripSourceHash` and the one-off `--migrate-stamps` path that moves
// an existing repo off it.
//
// Naming (directory-summary filename, file-summary suffix) is configurable; the
// defaults below reproduce the original behaviour. Unit-tested in
// DocSummaries.unit.test.ts; the Effect program is in ../../program/summaries/CheckSummaries.ts.
//
// `hashContent` itself lives in `../hashing.ts`, not here — it's genuinely
// shared (links/CheckRefs.ts hashes REFERENCED targets with the exact same
// function), not summary-specific; found via an import-graph audit that
// this file was the one summaries/ module a links/ program also depended on.

export type SummaryStatus = 'missing' | 'ok' | 'stale'

/** Configurable filenames for the summary system. */
export interface Naming {
  /** Per-directory digest filename, e.g. `_SUMMARY.md`. */
  readonly dirSummary: string
  /** Sibling file-summary suffix, e.g. `.summary.md` (`foo.md` -> `foo.summary.md`). */
  readonly fileSummarySuffix: string
}

/** Defaults matching the original hard-coded convention. */
export const DEFAULT_NAMING: Naming = {
  dirSummary: '_SUMMARY.md',
  fileSummarySuffix: '.summary.md',
}

export interface NeedsSummaryArgs {
  readonly lineCount: number
  readonly naming?: Naming
  readonly path: string
  readonly thresholdLines: number
}

export interface ClassifyArgs {
  readonly recordedHash: string | null
  readonly sourceHash: string
  readonly summaryExists: boolean
}

/** A Markdown file with more lines than this must carry a summary. */
export const DEFAULT_THRESHOLD_LINES = 30

const HASH_RE = /<!--\s*source-sha256:\s*([a-f0-9]{64})\s*-->/

/** The top of a summary, where cairn ever wrote a legacy stamp: an optional BOM (1), an
 * optional YAML front matter block (2) — a stamp cairn prepended above front matter
 * broke it, so people moved it just below, and `withSourceHash`'s replace-in-place then
 * kept rewriting it there — then one or more consecutive stamps, each on its own line,
 * separated only by line breaks (3), and the line break(s) after them. No other
 * whitespace: an indented (code block) stamp isn't one cairn wrote. See
 * `stripSourceHash`. */
const LEADING_STAMPS_RE =
  /^(\uFEFF?)((?:---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n)?)((?:(?:\r?\n)*<!--\s*source-sha256:\s*[a-f0-9]{64}\s*-->[ \t]*)+)(?:\r?\n)*/

/** Count lines, ignoring a single trailing newline. */
export const countLines = (content: string): number => {
  const lines = content.split('\n')
  if (lines.at(-1) === '') {
    lines.pop()
  }
  return lines.length
}

/** True for the generated summary files themselves. */
export const isSummaryFile = (path: string, naming: Naming = DEFAULT_NAMING): boolean =>
  path.endsWith(naming.fileSummarySuffix)

/** `docs/a/foo.md` -> `docs/a/foo.summary.md` (suffix configurable). */
export const summaryPathFor = (path: string, naming: Naming = DEFAULT_NAMING): string =>
  path.replace(/\.md$/, naming.fileSummarySuffix)

/** A non-summary Markdown file longer than the threshold must have a summary. */
export const needsSummary = ({
  lineCount,
  naming = DEFAULT_NAMING,
  path,
  thresholdLines,
}: NeedsSummaryArgs): boolean => {
  if (!path.endsWith('.md')) {
    return false
  }
  if (isSummaryFile(path, naming)) {
    return false
  }
  return lineCount > thresholdLines
}

/** The HTML-comment stamp a summary must carry to declare which source it reflects. */
export const sourceHashTag = (hash: string): string => `<!-- source-sha256: ${hash} -->`

/** Read back the source hash recorded in a summary, or null if absent. */
export const extractSourceHash = (summaryContent: string): string | null => HASH_RE.exec(summaryContent)?.[1] ?? null

/** Return the summary content stamped with `hash` (replacing any existing stamp).
 * Retained only for the one-off `--migrate-stamps` path (`CheckSummaries.ts`),
 * which needs to recognise the OLD in-content form while migrating a repo off
 * it — the ongoing stamp mechanism now lives in a `.cairn/**` sidecar
 * (`StampStore.ts`), never in a summary's own content. */
export const withSourceHash = (summaryContent: string, hash: string): string => {
  const tag = sourceHashTag(hash)
  if (HASH_RE.test(summaryContent)) {
    return summaryContent.replace(HASH_RE, tag)
  }
  return `${tag}\n\n${summaryContent}`
}

/**
 * Remove the legacy in-content stamp(s) at the top of a summary (and the blank
 * line `withSourceHash` used to insert after each), leaving pure authored prose.
 * Runs on every summary on every `--stamp` (and `--migrate-stamps`), before the
 * hash goes to its `.cairn/**` sidecar instead. A no-op (returns `summaryContent`
 * unchanged) when no stamp is at the top.
 *
 * Only the TOP (see `LEADING_STAMPS_RE`: after any BOM and YAML front matter, both
 * kept) — scoped by position, not by pattern alone, because a summary's own prose can
 * quote a real-looking stamp (one summarising a doc about this format), and this write
 * must never touch authored text (AGENTS.md, content-mutation safety). Every
 * consecutive stamp there goes, not just the first (issue #157: a merge that kept both
 * sides' line-1 stamps used to leave the second behind); a stamp further down is left
 * alone as prose.
 */
export const stripSourceHash = (summaryContent: string): string => {
  const top = LEADING_STAMPS_RE.exec(summaryContent)
  return top === null ? summaryContent : `${top[1]}${top[2]}${summaryContent.slice(top[0].length)}`
}

/** The hash in the first legacy stamp at the top of a summary — exactly the stamp(s)
 * `stripSourceHash` removes — or null. What the softer "legacy inline stamp (format
 * migration)" report keys on, so it only ever names a stamp `--stamp` will clear. */
export const extractLeadingSourceHash = (summaryContent: string): string | null => {
  const stamps = LEADING_STAMPS_RE.exec(summaryContent)?.[3]
  return stamps === undefined ? null : extractSourceHash(stamps)
}

/** Classify a summary: missing, stale (hash absent or mismatched) or ok. */
export const classifySummary = ({ recordedHash, sourceHash, summaryExists }: ClassifyArgs): SummaryStatus => {
  if (!summaryExists) {
    return 'missing'
  }
  if (recordedHash !== sourceHash) {
    return 'stale'
  }
  return 'ok'
}
