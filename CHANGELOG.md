# Changelog

## 0.5.0 (unreleased)

- **Node 24** — `engines.node >=24`, CI/workflows on Node 24, `@types/node` 24.
- **Version metadata** — package and UI version **0.5.0** (AppImage `Airlock-0.5.0.AppImage`).
- **#62** — Renderer plain-text export without `node:path` in the browser bundle (fixes session open crash).
- **#63** — Sandbox KasmVNC IPv4 / headless canvas fixes for sealed-session display.
- **#64** — README demo captures (`capturePage`), receipt signing-key warning bar layout, `scripts/local-ci.sh` parity docs.
- **Release dry run** — `scripts/release-dry-run.sh` and `docs/RELEASE_CHECKLIST.md` for unsigned AppImage + local sandbox smoke before tagging.
- Draft notes: `docs/RELEASE_NOTES_v0.5.0.md`.

## 0.4.1

- Managed-container lifecycle (#36): owner-PID labels, stale recovery on startup, shutdown on quit/crash; harness destroy orphan retry.
- Version metadata and displayed app version aligned to 0.4.1.

## 0.4.0

Portfolio-ready beta.

- CI green on `main`: lockfile committed, Prettier fixes, Docker sandbox test loads the image and polls KasmVNC readiness (#25, #26).
- Release workflow: `v*` tags build unsigned installers (Linux AppImage required; macOS DMG and Windows NSIS best-effort) and attach them to a GitHub Release. The sandbox image is published to GHCR by `publish-sandbox.yml` on the same tag.
- Installers use the app icons in `packages/ui/build/icons`.
- Versions bumped to 0.4.0.

## 0.3.1

- Bundled sandbox build context in installer, GHCR publish workflow, end-user setup docs, MIME-sniffed drops, README refresh.

## 0.3.0

- Artefact capture and deterministic session analysis.

## 0.2.0

- Network mode control and URL sessions.
