# Session export (opt-in)

Airlock does **not** persist sessions by default. After **Analyze session**, the user may click **Export session JSON**, choose a path in the native save dialog, and write a single JSON file to disk. Nothing is uploaded or sent over the network.

Signed inspection receipts (JSON + PDF) use a separate **Export signed receipt** control and a different schema.

## Schema

- **Version field:** `schemaVersion` (currently `3`)
- **Machine-readable schema:** [`session-export.schema.json`](./session-export.schema.json)

## Contents

| Section | Description |
|---------|-------------|
| `session` | Session id, optional container id, timing/network metadata, and input descriptor |
| `session.inputFingerprint` | For files: basename, size, MIME, extension, and SHA-256 hash (no file bytes). For URLs: the requested URL. |
| `artefacts.logs` | Structured events captured during the session (sorted by timestamp for deterministic export) |
| `analysis` | Lightweight analysis summary plus `analyzedAt` (ISO-8601 timestamp recorded when analysis ran) |
| `triage` | Static triage lifecycle (`status`, optional `startedAt` / `completedAt` / `failedAt`, optional `report`) |

## Serializer

The pure function `serializeSessionExport` in `@airlock/core` builds the JSON object. `prepareSessionExport` gathers artefacts, fingerprints, recorded analysis, and triage state, then formats JSON for the save dialog.

Unit tests:

- `packages/core/src/session/sessionExport.test.ts`
- `packages/core/src/session/prepareSessionExport.test.ts`