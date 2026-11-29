---
'@sledorze/cairn': patch
---

`--stamp` (and `--migrate-stamps`) no longer deletes a stamp-shaped line from a summary's own prose. They strip the legacy in-content `<!-- source-sha256: … -->` stamp from every summary on every run, and used to remove the first such comment anywhere in the file — so a summary that quoted the old format (e.g. one summarising a doc about it) lost that line on every `--stamp`. They now strip only the stamp(s) at the very top, the one place cairn ever wrote one, and every consecutive stamp there rather than just the first (#157: a merge that kept both sides' stamps used to leave one behind).

Can't flip a passing repo to failing. The one visible difference: a legacy stamp someone hand-moved below the top is now left in place as ordinary text — it's inert either way (freshness lives in `.cairn/**`); delete it by hand if you want it gone. Programmatic API: `stripSourceHash` has the same new behavior.
