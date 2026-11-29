import { describe, expect, it } from 'vitest'

import { hashContent } from '../hashing.ts'
import {
  classifySummary,
  countLines,
  extractLeadingSourceHash,
  extractSourceHash,
  isSummaryFile,
  needsSummary,
  sourceHashTag,
  stripSourceHash,
  summaryPathFor,
  withSourceHash,
} from './DocSummaries.ts'

describe('isSummaryFile()', () => {
  it('recognises generated summary files', () => {
    expect(isSummaryFile('docs/a/foo.summary.md')).toBeTruthy()
    expect(isSummaryFile('docs/a/foo.md')).toBeFalsy()
  })
})

describe('summaryPathFor()', () => {
  it('derives the sibling summary path', () => {
    expect(summaryPathFor('docs/a/foo.md')).toBe('docs/a/foo.summary.md')
  })
})

describe('countLines()', () => {
  it('counts lines and ignores a single trailing newline', () => {
    expect(countLines('a\nb\nc')).toBe(3)
    expect(countLines('a\nb\nc\n')).toBe(3)
    expect(countLines('')).toBe(0)
    expect(countLines('one')).toBe(1)
  })
})

describe('needsSummary()', () => {
  it('flags a long non-summary markdown file', () => {
    expect(needsSummary({ lineCount: 31, path: 'docs/a/big.md', thresholdLines: 30 })).toBeTruthy()
  })

  it('ignores short files (at or below the threshold)', () => {
    expect(needsSummary({ lineCount: 30, path: 'docs/a/small.md', thresholdLines: 30 })).toBeFalsy()
  })

  it('never requires a summary of a summary', () => {
    expect(needsSummary({ lineCount: 999, path: 'docs/a/big.summary.md', thresholdLines: 30 })).toBeFalsy()
  })

  it('ignores non-markdown files', () => {
    expect(needsSummary({ lineCount: 999, path: 'docs/a/data.json', thresholdLines: 30 })).toBeFalsy()
  })
})

describe('hashContent()', () => {
  it('is deterministic and content-sensitive', () => {
    expect(hashContent('abc')).toBe(hashContent('abc'))
    expect(hashContent('abc')).not.toBe(hashContent('abd'))
    expect(hashContent('abc')).toMatch(/^[a-f0-9]{64}$/)
  })
})

describe('extractSourceHash()', () => {
  it('reads back the stamped hash', () => {
    const hash = hashContent('# source')
    const summary = `${sourceHashTag(hash)}\n\n# résumé`
    expect(extractSourceHash(summary)).toBe(hash)
  })

  it('returns null when no stamp is present', () => {
    expect(extractSourceHash('# résumé sans tampon')).toBeNull()
  })
})

describe('withSourceHash()', () => {
  it('prepends a stamp when none exists and is readable back', () => {
    const out = withSourceHash('# résumé', 'a'.repeat(64))
    expect(extractSourceHash(out)).toBe('a'.repeat(64))
    expect(out.endsWith('# résumé')).toBeTruthy()
  })

  it('replaces an existing stamp in place', () => {
    const first = withSourceHash('# r', 'a'.repeat(64))
    const second = withSourceHash(first, 'b'.repeat(64))
    expect(extractSourceHash(second)).toBe('b'.repeat(64))
    expect(second.split('source-sha256').length - 1).toBe(1)
  })
})

describe('stripSourceHash() (migration off the legacy in-content stamp, S7)', () => {
  it('removes the stamp comment and the blank line after it, leaving pure prose', () => {
    const stamped = withSourceHash('# résumé', 'a'.repeat(64))
    expect(stripSourceHash(stamped)).toBe('# résumé')
  })

  it('is a no-op when no stamp is present', () => {
    expect(stripSourceHash('# résumé sans tampon')).toBe('# résumé sans tampon')
  })

  it('leaves only the stamp removed when the summary has no trailing content', () => {
    const stampOnly = sourceHashTag('a'.repeat(64))
    expect(stripSourceHash(stampOnly)).toBe('')
  })

  // Issue #157: a merge that kept both sides' line-1 stamp left the second behind.
  it('removes every consecutive stamp at the top, not just the first', () => {
    const doubled = `${sourceHashTag('1'.repeat(64))}\n${sourceHashTag('a'.repeat(64))}\n\n# Summary\n`
    expect(stripSourceHash(doubled)).toBe('# Summary\n')
  })

  it('removes a top stamp preceded by blank lines, as before', () => {
    const tag = sourceHashTag('a'.repeat(64))
    expect(stripSourceHash(`\n\n${tag}\n\n# r`)).toBe('# r')
  })

  // Review of #157: old cairn's replace-in-place kept rewriting a stamp wherever it sat,
  // and one prepended above front matter broke it — so stamps just below it are real.
  it('removes stamps just below YAML front matter, keeping the front matter', () => {
    const tag = sourceHashTag('a'.repeat(64))
    expect(stripSourceHash(`---\ntitle: A\n---\n${tag}\n\n# A\n`)).toBe('---\ntitle: A\n---\n# A\n')
    expect(extractLeadingSourceHash(`---\ntitle: A\n---\n${tag}\n# A\n`)).toBe('a'.repeat(64))
  })

  it('keeps a BOM and consumes CRLF line breaks', () => {
    const tag = sourceHashTag('a'.repeat(64))
    expect(stripSourceHash(`\uFEFF${tag}\r\n\r\n# S\r\n`)).toBe('\uFEFF# S\r\n')
    expect(stripSourceHash(`${tag}\r\n${tag}\r\n\r\n# S`)).toBe('# S')
  })

  it('leaves an indented (code block) stamp at the top alone, and detection agrees', () => {
    const indented = `    ${sourceHashTag('a'.repeat(64))}\n\n# S\n`
    expect(stripSourceHash(indented)).toBe(indented)
    expect(extractLeadingSourceHash(indented)).toBeNull()
  })

  it('detects only what it strips: a stamp below the top is not a legacy stamp', () => {
    const prose = `# Format\n\n${sourceHashTag('c'.repeat(64))}\n`
    expect(extractSourceHash(prose)).toBe('c'.repeat(64))
    expect(extractLeadingSourceHash(prose)).toBeNull()
  })

  // The write runs on every summary on every `--stamp`: a stamp-shaped example in the
  // summary's own prose (one summarising a doc about this format) is authored text.
  it('leaves a stamp-shaped line below the top untouched, with or without a real top stamp', () => {
    const prose = `# Format\n\nThe old stamp looked like:\n\n${sourceHashTag('c'.repeat(64))}\n`
    expect(stripSourceHash(prose)).toBe(prose)
    const topTag = sourceHashTag('a'.repeat(64))
    expect(stripSourceHash(`${topTag}\n\n${prose}`)).toBe(prose)
  })
})

describe('classifySummary()', () => {
  it('returns missing when the summary does not exist', () => {
    expect(classifySummary({ recordedHash: null, sourceHash: 'a', summaryExists: false })).toBe('missing')
  })

  it('returns stale when the stamp is absent', () => {
    expect(classifySummary({ recordedHash: null, sourceHash: 'a', summaryExists: true })).toBe('stale')
  })

  it('returns stale when the stamped hash no longer matches the source', () => {
    expect(classifySummary({ recordedHash: 'old', sourceHash: 'new', summaryExists: true })).toBe('stale')
  })

  it('returns ok when the stamped hash matches the source', () => {
    expect(classifySummary({ recordedHash: 'same', sourceHash: 'same', summaryExists: true })).toBe('ok')
  })
})
