---
'@sledorze/cairn': patch
---

`--stamp` (and `--migrate-stamps`) no longer deletes a stamp-shaped line from a summary's own prose (#157). Both strip the legacy in-content `<!-- source-sha256: … -->` stamp from every summary on every run, and used to remove the first such comment anywhere in the file, so a summary that quoted the old format (e.g. one summarising a doc about it) lost that line on every `--stamp`. They now strip only stamps at the top of a summary, where cairn always wrote them: after an optional byte-order mark and YAML front matter (both kept), every consecutive stamp there, not just the first (a merge that kept both sides' stamps used to leave one behind). CRLF line endings are handled.

The `legacy inline stamp (format migration, not drift)` status follows the same rule, so it only ever names a stamp `--stamp` will actually clear. Can't flip a passing repo to failing. One visible difference: a stamp placed further down a summary by hand is now treated as ordinary text — reported as `stale (source changed)` rather than as a legacy stamp until re-stamped, and left in the file; delete it by hand if you want it gone. Programmatic API: `stripSourceHash` has the new behavior, and `extractLeadingSourceHash` is new (`extractSourceHash` is unchanged).
