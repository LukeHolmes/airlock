# Release checklist — v0.5.0

Draft reference for maintainers. **Do not merge this doc as a substitute for reading CI and workflow files.**

## Preconditions

- [ ] Stacked PRs landed on `main` (at minimum **#62**, **#63**, **#64** — renderer export fix, KasmVNC IPv4, README demo / warning bar).
- [ ] `LOCAL_CI_DOCKER=1 bash scripts/local-ci.sh` passes on the release commit.
- [ ] GitHub Actions billing unlocked (or accept a fully manual path below).
- [ ] `CHANGELOG.md`, `docs/RELEASE_NOTES_v0.5.0.md`, and `docs/RELEASE_NOTES.md` updated on the release branch.
- [ ] Version **0.5.0** in root `package.json` and `packages/ui/package.json`.

## Local dry run (no publish)

Matches unsigned `release.yml` + amd64 `publish-sandbox.yml` build locally:

```bash
bash scripts/release-dry-run.sh
```

- Output directory: `AIRLOCK_RELEASE_DRY_RUN_DIR` (default `/tmp/airlock-release-dry-run`).
- Writes `manifest.json` with AppImage **SHA-256** and size; **does not** commit binaries.
- Builds `airlock/sandbox:latest` and `airlock/sandbox:0.5.0` on the host (no GHCR push).
- Launches the AppImage under Xvfb with `APPIMAGE_EXTRACT_AND_RUN=1` when FUSE is unavailable, and requires `session:ready` (or a managed container) for PASS.

## Path A — Tag + GitHub Actions (preferred when billing works)

1. Merge release prep to `main`.
2. Tag and push:

   ```bash
   git checkout main
   git pull
   git tag -a v0.5.0 -m "Airlock v0.5.0"
   git push origin v0.5.0
   ```

3. **`.github/workflows/publish-sandbox.yml`** — builds and pushes multi-arch sandbox to GHCR:

   - `ghcr.io/<owner>/airlock-sandbox:0.5.0`
   - `ghcr.io/<owner>/airlock-sandbox:latest` (when enabled on tag)

4. **`.github/workflows/release.yml`** — builds unsigned installers and attaches them to a GitHub Release:

   - Linux **AppImage** (required artifact)
   - macOS DMG / Windows NSIS (matrix `continue-on-error: true`)

5. Verify the Release assets and that `docs/RELEASE_NOTES.md` body loaded correctly.

6. Mark the GitHub Release as **pre-release** until signing / clean-machine sign-off if still applicable.

## Path B — Manual (Actions blocked)

Luke runs these steps himself; agents must **not** push tags, GHCR, or publish releases.

1. On a clean Linux amd64 machine with Docker and Node 24:

   ```bash
   bash scripts/release-dry-run.sh
   ```

2. Optionally export the sandbox image for archival (local only):

   ```bash
   docker save airlock/sandbox:0.5.0 | gzip > airlock-sandbox-0.5.0-amd64.tar.gz
   ```

3. Copy the AppImage from `dist/Airlock-0.5.0.AppImage` to a secure store; record SHA-256 from `manifest.json`.

4. Create a **draft** GitHub Release (no auto-publish from CI):

   ```bash
   gh release create v0.5.0 \
     --draft \
     --title "Airlock v0.5.0" \
     --notes-file docs/RELEASE_NOTES.md \
     dist/Airlock-0.5.0.AppImage
   ```

5. When GHCR is available, build and push sandbox manually with the same Dockerfile context as CI (`packages/sandbox`), or run `workflow_dispatch` on `publish-sandbox.yml` with version `0.5.0`.

## Post-release

- [ ] Smoke-test the published AppImage on a real desktop (not only xvfb).
- [ ] Update portfolio / README if asset URLs change.
- [ ] Close release milestone issues.

## Never (agent / automation rules)

- No merge of release PRs without Luke.
- No `git push origin v*` from cloud agents unless explicitly instructed.
- No GHCR push, no `gh release create` without `--draft` from agents.
- No weakening container isolation or UI copy claiming files are “safe”.