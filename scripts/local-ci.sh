#!/usr/bin/env bash
# Free local substitute for GitHub Actions when Actions billing is unavailable.
# Maps .github/workflows/ci.yml, publish-sandbox.yml, and release.yml.
set -uo pipefail

REPO_SLUG="${LOCAL_CI_REPO:-LukeHolmes/airlock}"
BOT_NAME="Airlock Dev"
START_EPOCH=$(date +%s)
START_ISO=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

declare -a STEP_ORDER=()
declare -A STEP_RESULTS=()
OVERALL=pass

log() {
  printf '%s\n' "$*" >&2
}

record() {
  local key="$1"
  local value="$2"
  if [[ -z "${STEP_RESULTS[$key]+x}" ]]; then
    STEP_ORDER+=("$key")
  fi
  STEP_RESULTS["$key"]="$value"
  if [[ "$value" == fail ]]; then
    OVERALL=fail
  fi
}

skip() {
  local key="$1"
  local reason="$2"
  log "SKIPPED: ${key} (${reason})"
  record "$key" "skipped: ${reason}"
}

run_step() {
  local key="$1"
  shift
  log "==> ${key}"
  if "$@"; then
    record "$key" "pass"
    log "    ${key}: pass"
  else
    record "$key" "fail"
    log "    ${key}: fail"
  fi
}

docker_ok() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

want_docker() {
  [[ "${LOCAL_CI_DOCKER:-0}" == "1" ]]
}

maybe_docker_steps() {
  if ! want_docker; then
    skip "docker_build_ci" "set LOCAL_CI_DOCKER=1 to run (pnpm ci:docker)"
    skip "docker_security_profile" "set LOCAL_CI_DOCKER=1 to run (ci.yml container + VNC probe)"
    skip "docker_network_isolation" "set LOCAL_CI_DOCKER=1 to run (scripts/sandbox-network-isolation.sh)"
    skip "docker_triage_ci" "set LOCAL_CI_DOCKER=1 to run (scripts/sandbox-triage-ci.sh)"
    skip "docker_sandbox_build" "set LOCAL_CI_DOCKER=1 to run (pnpm sandbox:build)"
    skip "docker_sandbox_smoke" "set LOCAL_CI_DOCKER=1 to run (pnpm sandbox:smoke)"
    skip "docker_airlock_test" "set LOCAL_CI_DOCKER=1 to run (pnpm airlock:test)"
    skip "publish_sandbox_build_amd64" "set LOCAL_CI_DOCKER=1 for publish-sandbox PR amd64 build"
    skip "publish_sandbox_smoke_pr" "set LOCAL_CI_DOCKER=1 to run (publish-sandbox.yml PR smoke)"
    return
  fi

  if ! docker_ok; then
    local reason="LOCAL_CI_DOCKER=1 but docker daemon unavailable"
    skip "docker_build_ci" "$reason"
    skip "docker_security_profile" "$reason"
    skip "docker_network_isolation" "$reason"
    skip "docker_triage_ci" "$reason"
    skip "docker_sandbox_build" "$reason"
    skip "docker_sandbox_smoke" "$reason"
    skip "docker_airlock_test" "$reason"
    skip "publish_sandbox_build_amd64" "$reason"
    skip "publish_sandbox_smoke_pr" "$reason"
    return
  fi

  run_step docker_build_ci pnpm ci:docker

  run_step docker_security_profile bash -c '
    set -e
    docker network inspect airlock-ci-test >/dev/null 2>&1 || docker network create airlock-ci-test
    docker rm -f airlock-test 2>/dev/null || true
    docker run -d --name airlock-test \
      --network airlock-ci-test \
      --cap-drop ALL \
      --security-opt no-new-privileges \
      -p 127.0.0.1:6901:6901 \
      airlock/sandbox:test
    for i in $(seq 1 30); do
      if curl -sf http://127.0.0.1:6901/ >/dev/null || curl -skf https://127.0.0.1:6901/ >/dev/null; then
        break
      fi
      sleep 3
    done
    docker ps | grep -q airlock-test
    curl -sf http://127.0.0.1:6901/ >/dev/null || curl -skf https://127.0.0.1:6901/ >/dev/null
    docker stop airlock-test
    docker rm airlock-test
  '

  run_step docker_container_hardening bash -c '
    AIRLOCK_SANDBOX_IMAGE=airlock/sandbox:test \
    AIRLOCK_VNC_RELAY_IMAGE=airlock/vnc-relay:test \
    pnpm container:hardening
  '
  run_step docker_network_isolation bash scripts/sandbox-network-isolation.sh airlock/sandbox:test
  run_step docker_triage_ci bash scripts/sandbox-triage-ci.sh airlock/sandbox:test
  run_step docker_sandbox_build pnpm sandbox:build
  run_step docker_sandbox_smoke pnpm sandbox:smoke
  run_step docker_airlock_test pnpm airlock:test

  run_step publish_sandbox_build_amd64 bash -c '
    DOCKER_BUILDKIT=1 docker buildx build --load \
      --platform linux/amd64 \
      -t airlock/sandbox:pr-test-amd64 \
      ./packages/sandbox
  '
  run_step publish_sandbox_smoke_pr bash -c '
    AIRLOCK_SANDBOX_IMAGE=airlock/sandbox:pr-test-amd64 bash scripts/sandbox-smoke.sh
  '
}

# GitHub-only / non-default local steps (see docs/local-ci.md for workflow map).
skip "ci_summary" "GitHub Actions aggregate job (ci.yml ci-summary)"
skip "publish_sandbox_meta" "GitHub Actions only (publish-sandbox.yml Resolve version)"
skip "publish_sandbox_build_arm64" "GitHub Actions arm64 runner (publish-sandbox.yml)"
skip "publish_sandbox_manifest" "requires GHCR publish (publish-sandbox.yml)"
skip "publish_sandbox_smoke_published" "requires GHCR pull (publish-sandbox.yml)"
skip "release_build_linux" "release.yml tag workflow (electron-builder AppImage)"
skip "release_build_macos" "release.yml runs on macos-latest"
skip "release_build_windows" "release.yml runs on windows-latest"
skip "release_github_release" "release.yml GitHub Release upload step"

# ci.yml — typecheck job (ubuntu-latest)
run_step install pnpm install --frozen-lockfile
run_step typecheck pnpm typecheck
run_step core_unit_tests pnpm --filter @airlock/core test
run_step ui_tests pnpm --filter @airlock/ui test
run_step build pnpm build
# ci.yml — lint job (ubuntu-latest); repo also exposes this as pnpm ci:lint
run_step lint pnpm ci:lint

maybe_docker_steps

END_EPOCH=$(date +%s)
DURATION=$((END_EPOCH - START_EPOCH))
BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
SHA=$(git rev-parse HEAD 2>/dev/null || echo "unknown")

STEPS_TMP=$(mktemp)
trap 'rm -f "$STEPS_TMP"' EXIT
for key in "${STEP_ORDER[@]}"; do
  node -e 'console.log(JSON.stringify({k:process.argv[1],v:process.argv[2]}))' "$key" "${STEP_RESULTS[$key]}" >>"$STEPS_TMP"
done

export LOCAL_CI_TS="$START_ISO"
export LOCAL_CI_REPO="$REPO_SLUG"
export LOCAL_CI_BRANCH="$BRANCH"
export LOCAL_CI_SHA="$SHA"
export LOCAL_CI_BOT="$BOT_NAME"
export LOCAL_CI_RESULT="$OVERALL"
export LOCAL_CI_DURATION="$DURATION"

JSON_LINE=$(
  STEPS_FILE="$STEPS_TMP" node - <<'NODE'
const fs = require("fs");
const steps = {};
for (const line of fs.readFileSync(process.env.STEPS_FILE, "utf8").trim().split("\n")) {
  if (!line) continue;
  const row = JSON.parse(line);
  steps[row.k] = row.v;
}
const payload = {
  ts: process.env.LOCAL_CI_TS,
  repo: process.env.LOCAL_CI_REPO,
  branch: process.env.LOCAL_CI_BRANCH,
  sha: process.env.LOCAL_CI_SHA,
  bot: process.env.LOCAL_CI_BOT,
  result: process.env.LOCAL_CI_RESULT,
  steps,
  duration_s: Number(process.env.LOCAL_CI_DURATION),
  note: "local-ci.sh",
};
console.log("LOCAL_CI_RESULT=" + JSON.stringify(payload));
NODE
)

printf '%s\n' "$JSON_LINE"

if [[ -n "${LOCAL_CI_LOG:-}" ]]; then
  printf '%s\n' "$JSON_LINE" >>"$LOCAL_CI_LOG"
fi

if [[ "$OVERALL" == "pass" ]]; then
  exit 0
fi
exit 1