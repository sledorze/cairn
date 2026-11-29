---
'@sledorze/cairn': patch
---

`--refs` reports now group drifted references by what they need (#133). First, under "Re-read whether each claim still holds", every code or other non-doc target, plus any doc target whose declared kind carries guidance; then, under "Linked docs changed: usually a skim, then re-stamp", plain `.md`/`.mdx`/`.markdown` targets — each with its count. Before, both arrived in one list, so the one code change that needed a real re-read sat among doc-prose edits that usually just need a re-stamp. Same entries, same exit code — output layout only; a script parsing the report text may need its patterns updated.
