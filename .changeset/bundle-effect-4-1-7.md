---
'@sledorze/cairn': patch
---

The bundled `cairn` CLI is now built against `effect` 4.1.7 (was 4.1.2), picking up upstream patch fixes. No behavior change to checks, flags, or config; the `effect` peer-dependency range for the library entrypoint is unchanged (`^4.1.2`).
