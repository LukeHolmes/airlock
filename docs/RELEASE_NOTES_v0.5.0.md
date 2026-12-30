# Airlock v0.5.0 (draft)

**Draft** — not released. Installers from this branch are **unsigned**. A supported container engine (Docker Desktop, Docker Engine, Podman, OrbStack, Colima, etc.) is required for sessions.

**Node 24** is required to build and run tooling from source (`engines.node >=24`).

## v0.5 milestones (M0–M6) on main

- **M0 — Hardening:** per-container CPU/memory/PID limits, bounded tmpfs scratch, seccomp profile, optional `runsc`, renderer security audit.
- **M1 — Static triage:** in-container ExifTool, YARA, PDF/Office probes; Nutrition Label side panel and JSON export.
- **M2 — X-ray:** invisible Unicode, QR decode, URL/punycode/homoglyph warnings.
- **M3 — Inspection receipt:** signed export bundle (JSON + PDF), local Ed25519 key, verify tooling.
- **M4 — Export:** flattened PDF rebuild, plain-text export, scrubbed clipboard drawer.
- **M5 — Friction reduction:** multi-engine auto-detect with hardening refusal, Open in Airlock / `airlock://` handoff.
- **M6 — Trick-file kit:** benign fixture corpus and CI assertions (`scripts/sandbox-triage-ci.sh`).

Isolation is unchanged: ephemeral containers, **network off by default** for file workflows, `cap-drop: ALL`, seccomp, read-only input mounts, non-root user. Findings use **“No known risk indicators found (static checks)”** — not a guarantee of absence of risk.

## Stacked PR work (merge before tagging)

| PR | Summary |
|----|---------|
| **#62** | Renderer/session fixes on the release stack (includes browser-safe plain-text export — fixes `node:path` crash in the renderer) |
| **#63** | KasmVNC headless canvas: IPv4 WebSocket URL / framebuffer visibility fixes in sandbox |
| **#64** | README demo (`capturePage` GIF + stills), receipt-key warning bar below header, local-ci validation |
| **#54** | ExifTool on PATH in sandbox image; fixture 13 expects real EXIF JSON |
| **#57** | Pre-test bug sweep: buildx `ci:docker`, Alpine `exiftool` package, electron-builder 26 NSIS schema, first-run docs |
| **#58** | Fail-closed egress isolation script; release `contents: write` scoped to release job; Vitest 4 projects |
| **Node 24 prep** | `engines.node >=24`, version **0.5.0** metadata (no tag, no publish until checklist) |

## Sandbox image (GHCR)

When maintainers tag `v0.5.0` and run publish-sandbox (separate action):

```text
ghcr.io/lukeholmes/airlock-sandbox:0.5.0
ghcr.io/lukeholmes/airlock-sandbox:latest
```

First-run still falls back to bundled build context if the registry is unreachable.

## Install (expected artifacts)

- **Linux:** `Airlock-0.5.0.AppImage` (unsigned)
- **macOS:** DMG (unsigned; optional CI job)
- **Windows:** NSIS installer (unsigned; optional CI job)

See `docs/getting-started.md` for engine setup and first-run sandbox download/build.

## Validation

- **`scripts/local-ci.sh`** with `LOCAL_CI_DOCKER=1` maps CI + docker + publish-sandbox PR amd64 build + smoke on maintainer VMs.
- **`scripts/release-dry-run.sh`** — unsigned AppImage + local `airlock/sandbox:*` tags + one xvfb session smoke; see `docs/RELEASE_CHECKLIST.md`.

## Known issues

- **Headless / xvfb KasmVNC:** automated captures use Electron `capturePage` where needed; still validate on a real desktop before shipping marketing assets.
- **GHCR tag freshness:** pre-release registry tags may lag bundled sandbox fixes; offline or pull-failure paths use the bundled Docker build context.
- **Windows/macOS installers:** not exercised on every cloud validation run; treat Linux AppImage as the primary CI artifact until signed releases land.