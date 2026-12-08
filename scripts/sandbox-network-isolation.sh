#!/usr/bin/env bash
# Fail-closed egress checks for Airlock sandbox images (production network modes).
# Usage: sandbox-network-isolation.sh IMAGE
set -euo pipefail

IMAGE="${1:?usage: sandbox-network-isolation.sh IMAGE}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SECCOMP="${AIRLOCK_SECCOMP_PROFILE:-$ROOT/packages/core/src/docker/seccomp/airlock.profile.json}"
INTERNAL_NET="airlock-egress-internal-$$"
PROBE_TIMEOUT="${AIRLOCK_EGRESS_PROBE_TIMEOUT:-3}"

cleanup() {
  docker network rm "$INTERNAL_NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "[isolation] FAIL: image not found: $IMAGE"
  exit 1
fi

if [ ! -f "$SECCOMP" ]; then
  echo "[isolation] FAIL: seccomp profile missing: $SECCOMP"
  exit 1
fi

# Shared hardened flags (match ContainerManager defaults; do not weaken).
HARDEN=(
  --cap-drop ALL
  --security-opt no-new-privileges
  --security-opt "seccomp=${SECCOMP}"
  --read-only
  --tmpfs /tmp:exec,size=64m
)

# Prints nothing; exit 0 if any egress probe succeeded.
read -r -d '' EGRESS_PROBE <<'PROBE' || true
set +e
TIMEOUT="${AIRLOCK_EGRESS_PROBE_TIMEOUT:-3}"

tcp_ok() {
  if command -v timeout >/dev/null 2>&1; then
    timeout "$TIMEOUT" bash -c 'echo >/dev/tcp/1.1.1.1/443' 2>/dev/null
    return $?
  fi
  bash -c "echo >/dev/tcp/1.1.1.1/443" 2>/dev/null
}

https_ok() {
  if command -v wget >/dev/null 2>&1; then
    wget -q --spider --timeout="$TIMEOUT" https://1.1.1.1 2>/dev/null && return 0
  fi
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time "$TIMEOUT" https://1.1.1.1 >/dev/null 2>&1 && return 0
  fi
  return 1
}

dns_ok() {
  if command -v getent >/dev/null 2>&1; then
    getent hosts one.one.one.one >/dev/null 2>&1 && return 0
  fi
  if command -v nslookup >/dev/null 2>&1; then
    nslookup one.one.one.one >/dev/null 2>&1 && return 0
  fi
  return 1
}

tcp_ok && exit 0
https_ok && exit 0
dns_ok && exit 0
exit 1
PROBE

run_probe() {
  local network="$1"
  docker run --rm \
    --network "$network" \
    "${HARDEN[@]}" \
    -e "AIRLOCK_EGRESS_PROBE_TIMEOUT=${PROBE_TIMEOUT}" \
    --entrypoint sh \
    "$IMAGE" \
    -c "$EGRESS_PROBE"
}

runner_online() {
  docker run --rm --network bridge alpine:3.21 \
    wget -q --spider --timeout=5 https://1.1.1.1 2>/dev/null
}

assert_no_egress() {
  local label="$1"
  local network="$2"
  echo "[isolation] Probing egress ($label, network=$network)..."
  if run_probe "$network"; then
    echo "[isolation] FAIL: egress succeeded under $label (network=$network)"
    return 1
  fi
  echo "[isolation] OK: no egress under $label"
}

echo "[isolation] Runner connectivity check..."
if runner_online; then
  echo "[isolation] Positive control: hardened probe on bridge should detect egress..."
  if run_probe bridge; then
    echo "[isolation] OK: positive control saw egress on bridge (probe works)"
  else
    echo "[isolation] FAIL: positive control could not detect egress on bridge — probe may be broken"
    exit 1
  fi
else
  echo "[isolation] SKIP: positive control (runner has no internet)"
fi

assert_no_egress "production default" none
docker network create --internal "$INTERNAL_NET" >/dev/null
assert_no_egress "internal bridge" "$INTERNAL_NET"

echo "[isolation] All egress checks passed"