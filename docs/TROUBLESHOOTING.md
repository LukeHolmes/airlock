# Troubleshooting

Symptoms and fixes aligned with the current codebase. For billing-free CI parity on Linux, see [local-ci.md](local-ci.md).

## Docker not running or permission denied

**Symptoms:** `Cannot connect to the Docker daemon`, `connect EACCES /var/run/docker.sock`, first-run setup stuck on engine check.

**Checks:**

```bash
docker info
```

**Fixes:**

- Start the daemon (`sudo systemctl start docker` on systemd distros, or `sudo dockerd` on minimal VMs).
- Add your user to the `docker` group **or** adjust socket permissions (cloud agents often use `sudo chmod 666 /var/run/docker.sock` — understand the security tradeoff).

The orchestrator probes the engine via dockerode (`packages/core/src/docker/engineDetect.ts`).

## Docker Buildx / BuildKit missing

**Symptoms:** `pnpm sandbox:build` or `pnpm ci:docker` fails on `COPY <<EOF` heredocs or `TARGETARCH`.

**Fixes:**

- Install buildx and use BuildKit: `DOCKER_BUILDKIT=1 docker buildx build --load …` (see root `package.json` `sandbox:build` / `ci:docker`).
- Create a builder if none exists: `docker buildx create --use --name airlock-builder`.

Documented in [CLEAN_MACHINE_TEST.md](CLEAN_MACHINE_TEST.md).

## Sandbox image pull or build failures

**Symptoms:** First-run “preparing sandbox” errors, `ensureImageExists` failures, missing `airlock/sandbox:latest`.

**Fixes:**

- Build locally: `pnpm ci:docker` (tags `airlock/sandbox:test` in CI) or `pnpm sandbox:build` (`airlock/sandbox:latest`).
- Set `AIRLOCK_SANDBOX_IMAGE` when running smoke/harness scripts to match the tag you built.
- Alpine package drift in the Dockerfile can break `apk add` on new Alpine versions — check CI/docker-build logs for missing packages.

Bundled-image path: `configureSandboxImage` / `ensureSandboxImageReady` in core.

## KasmVNC black screen or VNC never ready

**Symptoms:** `waitForVncReady` timeouts, browser/Electron shows black canvas, HTTP to `:6901` works.

**Causes:**

- **Headless / xvfb / CI VMs** often cannot render WebGL/canvas (see [CLEAN_MACHINE_TEST.md](CLEAN_MACHINE_TEST.md)).
- Container still starting — file sessions wait for `vnc.html` (up to configured timeout in `ContainerManager`).

**Fixes:**

- Test on a real desktop with GPU for visual confirmation.
- Check container logs: `docker logs <container-id>`.
- Verify host port publish on `127.0.0.1` (not `0.0.0.0` unless you changed defaults).

## Node 24

**Requirements:** root `package.json` `engines.node` is `>=24`. CI uses Node 24.

**Symptoms:** Older Node fails on syntax or undici behavior.

**Fix:** Install Node 24+ (`nvm install 24` or distro packages). A prior fix replaced undici `fetch` in VNC readiness probes with `node:http` — keep Node at 24 when developing.

## Linux permissions on file drops

**Symptoms:** Drop validation rejects files, bind mount fails, path outside allowed directories.

**Checks:** Drop pipeline in core validates paths and extensions before `createFileContainer` mounts `hostPath:containerPath:ro`.

**Fixes:**

- Drop from a readable path; avoid permission-only issues on `~/Downloads`.
- Do not expect writable mounts into the sandbox for the payload — input is **read-only** by design.

## Network / egress expectations

**Symptoms:** User expects zero egress during file viewing but DNS resolves inside the container.

**Explanation:** Default **file sessions** attach to the `airlock-isolated` bridge so VNC ports publish to localhost. Full egress lockdown on that bridge is **not** complete in v0.5.x (see [THREAT_MODEL.md](THREAT_MODEL.md)). URL sessions with network enabled use Docker `bridge`.

**Verification:**

```bash
pnpm container:hardening   # when merged; fails on file-session egress until policy ships
bash scripts/sandbox-network-isolation.sh airlock/sandbox:test
```

## local-ci / validation

```bash
# Default: no Docker steps
bash scripts/local-ci.sh

# Include Docker parity steps
LOCAL_CI_DOCKER=1 bash scripts/local-ci.sh
```

Skips GitHub-only release/publish jobs by design (`scripts/local-ci.sh`).

## Still stuck?

Capture: `docker version`, `node -v`, Airlock version/commit, and the relevant `[AIRLOCK]` log lines from the terminal or DevTools. For security-sensitive behavior, see [SECURITY.md](../SECURITY.md).