# Local CI (`scripts/local-ci.sh`)

GitHub Actions for this repo may be unavailable when billing limits apply. **`pnpm ci:local`** runs the Linux-friendly parts of the CI workflows on your machine and reports a single JSON summary line.

## Quick start

```bash
# Node 24 + pnpm 9 (see package.json engines)
pnpm ci:local
```

Optional: append the JSON result to a log file:

```bash
LOCAL_CI_LOG=./local-ci.log pnpm ci:local
```

## Docker steps (opt-in)

Sandbox image build, isolation probes, triage fixtures, and smoke tests need Docker. By default they are **skipped** with an explicit `SKIPPED: …` line each. To run them:

```bash
LOCAL_CI_DOCKER=1 pnpm ci:local
```

## Workflow map

| Workflow | Job / step | Local step key | Default |
|----------|------------|----------------|---------|
| **ci.yml** | `typecheck` → install | `install` | run |
| | `typecheck` | `typecheck` | run |
| | `typecheck` → core tests | `core_unit_tests` | run |
| | `typecheck` → UI tests | `ui_tests` | run |
| | `typecheck` → build | `build` | run |
| | `lint` → ESLint + format (+ import checks via `ci:lint`) | `lint` | run |
| | `docker-build` → build image | `docker_build_ci` | skip / `LOCAL_CI_DOCKER` |
| | `docker-build` → security + VNC probe | `docker_security_profile` | skip / `LOCAL_CI_DOCKER` |
| | `docker-build` → network isolation | `docker_network_isolation` | skip / `LOCAL_CI_DOCKER` |
| | `docker-build` → triage fixtures | `docker_triage_ci` | skip / `LOCAL_CI_DOCKER` |
| | (local parity) `sandbox:build` / smoke / harness | `docker_sandbox_*`, `docker_airlock_test` | skip / `LOCAL_CI_DOCKER` |
| | `ci-summary` | `ci_summary` | skipped (GitHub aggregate) |
| **publish-sandbox.yml** | Resolve version | `publish_sandbox_meta` | skipped |
| | Build amd64 / arm64 | `publish_sandbox_build_*` | skip / amd64 with Docker |
| | GHCR manifest + published smoke | `publish_sandbox_manifest`, `publish_sandbox_smoke_published` | skipped |
| | PR smoke | `publish_sandbox_smoke_pr` | skip / `LOCAL_CI_DOCKER` |
| **release.yml** | Linux / macOS / Windows build matrix | `release_build_*` | skipped |
| | GitHub Release upload | `release_github_release` | skipped |

## Exit code

- **0** — every step that ran (non-skipped) passed.
- **1** — at least one non-skipped step failed (remaining steps still run).

The last line on stdout is `LOCAL_CI_RESULT={...}` (ISO timestamp, branch, full SHA, per-step status).