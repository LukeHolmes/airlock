#!/usr/bin/env bash
# Local v0.5.0 release dry run: sandbox image (amd64, no push) + unsigned Linux AppImage + headless smoke session.
# Does not publish to GHCR or create a GitHub Release. Writes a manifest under AIRLOCK_RELEASE_DRY_RUN_DIR.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${AIRLOCK_RELEASE_DRY_RUN_DIR:-/tmp/airlock-release-dry-run}"
DISPLAY_NUM="${AIRLOCK_RELEASE_DISPLAY:-91}"
GEOM="${AIRLOCK_RELEASE_GEOM:-1920x1080x24}"
SMOKE_LOG="$OUT_DIR/appimage-smoke.log"
MANIFEST="$OUT_DIR/manifest.json"
DEMO_PDF="$(mktemp /tmp/airlock-release-demo-XXXXXX.pdf)"

log() { printf '[release-dry-run] %s\n' "$*" >&2; }

cleanup() {
  rm -f "$DEMO_PDF"
  if [[ -n "${APP_PID:-}" ]]; then kill "$APP_PID" 2>/dev/null || true; fi
  if [[ -n "${XVFB_PID:-}" ]]; then kill "$XVFB_PID" 2>/dev/null || true; fi
  docker rm -f "$(docker ps -q --filter label=app.airlock.managed)" 2>/dev/null || true
}
trap cleanup EXIT

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    log "FAIL: missing $1"
    exit 1
  }
}

for cmd in docker pnpm node sha256sum Xvfb; do
  require_cmd "$cmd"
done

docker info >/dev/null 2>&1 || {
  log "FAIL: docker daemon not available"
  exit 1
}

mkdir -p "$OUT_DIR"
: >"$SMOKE_LOG"

VERSION="$(node -p "require('$ROOT/package.json').version")"
log "Airlock v${VERSION} dry run → $OUT_DIR"

# Minimal PDF payload for one file session.
cat >"$DEMO_PDF" <<'PDF'
%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Contents 4 0 R>>endobj
4 0 obj<</Length 44>>stream
BT /F1 18 Tf 72 700 Td (Airlock release dry run) Tj ET
endstream
endobj
xref
0 5
trailer<</Size 5/Root 1 0 R>>
startxref
9
%%EOF
PDF

log "Building sandbox image (linux/amd64, local tags, no push)..."
DOCKER_BUILDKIT=1 docker buildx build --load \
  --platform linux/amd64 \
  -t "airlock/sandbox:latest" \
  -t "airlock/sandbox:${VERSION}" \
  "$ROOT/packages/sandbox"

SANDBOX_ID="$(docker image inspect "airlock/sandbox:${VERSION}" --format '{{.Id}}')"
SANDBOX_BYTES="$(docker image inspect "airlock/sandbox:${VERSION}" --format '{{.Size}}')"
log "Sandbox image id=${SANDBOX_ID} size=${SANDBOX_BYTES}"

cd "$ROOT"

APPIMAGE=""
for candidate in "$ROOT/dist/Airlock-${VERSION}.AppImage" "$ROOT/dist/"*.AppImage; do
  [[ -f "$candidate" ]] || continue
  APPIMAGE="$candidate"
  break
done

if [[ -z "$APPIMAGE" ]] || [[ "${AIRLOCK_RELEASE_SKIP_BUILD:-0}" != "1" ]]; then
  log "Installing dependencies..."
  pnpm install --frozen-lockfile

  log "Building app + Linux AppImage (unsigned, publish never)..."
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  pnpm build
  pnpm exec electron-builder --linux AppImage --publish never

  APPIMAGE=""
  for candidate in "$ROOT/dist/Airlock-${VERSION}.AppImage" "$ROOT/dist/"*.AppImage; do
    [[ -f "$candidate" ]] || continue
    APPIMAGE="$candidate"
    break
  done
fi

[[ -n "$APPIMAGE" ]] || {
  log "FAIL: no AppImage under dist/"
  exit 1
}
chmod +x "$APPIMAGE"
APPIMAGE_BYTES="$(stat -c%s "$APPIMAGE")"
APPIMAGE_SHA="$(sha256sum "$APPIMAGE" | awk '{print $1}')"
log "AppImage: $(basename "$APPIMAGE") bytes=${APPIMAGE_BYTES} sha256=${APPIMAGE_SHA}"

log "AppImage smoke under Xvfb :${DISPLAY_NUM} (one real session)..."
Xvfb ":${DISPLAY_NUM}" -screen 0 "${GEOM}" >/tmp/airlock-release-xvfb.log 2>&1 &
XVFB_PID=$!
export DISPLAY=":${DISPLAY_NUM}"
sleep 1

docker rm -f "$(docker ps -q --filter label=app.airlock.managed)" 2>/dev/null || true

SESSION_OK=false
(
  export ELECTRON_DISABLE_SANDBOX=1
  export APPIMAGE_EXTRACT_AND_RUN=1
  exec "$APPIMAGE" --disable-gpu --no-sandbox "$DEMO_PDF"
) >>"$SMOKE_LOG" 2>&1 &
APP_PID=$!

deadline=$((SECONDS + 120))
while [[ "$SECONDS" -lt "$deadline" ]]; do
  if grep -q 'session:ready' "$SMOKE_LOG"; then
    SESSION_OK=true
    break
  fi
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    break
  fi
  sleep 2
done

MANAGED_COUNT="$(docker ps -q --filter label=app.airlock.managed | wc -l | tr -d ' ')"
if [[ "$SESSION_OK" != true ]] && [[ "${MANAGED_COUNT:-0}" -gt 0 ]]; then
  SESSION_OK=true
fi

kill "$APP_PID" 2>/dev/null || true
APP_PID=""
sleep 2
docker rm -f "$(docker ps -q --filter label=app.airlock.managed)" 2>/dev/null || true

node -e '
const fs = require("fs");
const manifest = {
  version: process.argv[1],
  outDir: process.argv[2],
  sandbox: {
    tags: [`airlock/sandbox:${process.argv[1]}`, "airlock/sandbox:latest"],
    id: process.argv[3],
    sizeBytes: Number(process.argv[4]),
  },
  appImage: {
    path: process.argv[5],
    name: require("path").basename(process.argv[5]),
    sizeBytes: Number(process.argv[6]),
    sha256: process.argv[7],
  },
  smoke: {
    sessionReady: process.argv[8] === "true",
    managedContainersSeen: Number(process.argv[9]),
    log: process.argv[10],
  },
};
fs.writeFileSync(process.argv[11], JSON.stringify(manifest, null, 2) + "\n");
' "$VERSION" "$OUT_DIR" "$SANDBOX_ID" "$SANDBOX_BYTES" "$APPIMAGE" "$APPIMAGE_BYTES" \
  "$APPIMAGE_SHA" "$SESSION_OK" "${MANAGED_COUNT:-0}" "$SMOKE_LOG" "$MANIFEST"

if [[ "$SESSION_OK" != true ]]; then
  log "FAIL: AppImage did not reach session:ready (see $SMOKE_LOG)"
  tail -40 "$SMOKE_LOG" >&2 || true
  exit 1
fi

log "PASS: manifest written to $MANIFEST"
log "Smoke log: $SMOKE_LOG"