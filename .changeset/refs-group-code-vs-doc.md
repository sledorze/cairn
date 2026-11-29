---
'@sledorze/cairn': patch
---

`--refs` reports now group drifted references by what changed: code targets first, under "Code changed: re-read whether each claim about it still holds", then `.md` targets under "Linked docs changed: usually a skim, then re-stamp" — each with its count (#133). Before, both arrived in one list, so the one code change that needed a real re-read sat among doc-prose edits that usually just need a re-stamp. Same entries, same exit code — output layout only; a script parsing the report text may need its patterns updated.
