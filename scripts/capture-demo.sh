#!/usr/bin/env bash
# Capture README demo assets: real Electron (capturePage) + Docker sandbox on headless Xvfb.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MEDIA_DIR="${AIRLOCK_MEDIA_DIR:-$ROOT/docs/media}"
DISPLAY_NUM="${AIRLOCK_CAPTURE_DISPLAY:-90}"
GEOM="${AIRLOCK_CAPTURE_GEOM:-1920x1080x24}"
DEMO_PDF="$(mktemp /tmp/airlock-demo-capture-XXXXXX.pdf)"
FRAMES_DIR="$(mktemp -d /tmp/airlock-demo-frames-XXXXXX)"
ELECTRON_LOG="/tmp/airlock-capture-electron.log"
PID_FILE="/tmp/airlock-demo-electron.pid"
SIGNAL_FILE="/tmp/airlock-demo-capture-out"

cleanup() {
  rm -f "$DEMO_PDF" "$PID_FILE"
  rm -rf "$FRAMES_DIR"
  if [[ -n "${ELECTRON_PID:-}" ]]; then kill "$ELECTRON_PID" 2>/dev/null || true; fi
  if [[ -n "${XVFB_PID:-}" ]]; then kill "$XVFB_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

log() { printf '[capture-demo] %s\n' "$*"; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    log "FAIL: missing command: $1"
    exit 1
  }
}

for cmd in docker ffmpeg Xvfb xdotool convert identify pnpm node; do
  require_cmd "$cmd"
done

luma_stats() {
  local f="$1"
  identify -format 'mean_luma=%[fx:mean*255] stdev=%[fx:standard_deviation] bytes=%b' "$f"
}

verify_capture() {
  local f="$1"
  local min_bytes="$2"
  local min_stdev="$3"
  local stats
  stats="$(luma_stats "$f")"
  log "verify $f $stats"
  local bytes="${stats#*bytes=}"
  local stdev="${stats#*stdev=}"
  stdev="${stdev%% *}"
  awk -v b="$bytes" -v s="$stdev" -v min_b="$min_bytes" -v min_s="$min_stdev" 'BEGIN {
    if (b+0 < min_b+0 || s+0 < min_s+0) exit 1
  }' || {
    log "FAIL: $f failed quality gate (min_bytes=$min_bytes min_stdev=$min_stdev)"
    exit 1
  }
}

request_capture() {
  local out="$1"
  echo "$out" >"$SIGNAL_FILE"
  kill -USR1 "$ELECTRON_PID"
  for _ in $(seq 1 30); do
    [[ -f "$out" ]] && return 0
    sleep 0.2
  done
  log "FAIL: capture timed out for $out"
  exit 1
}

cat >"$DEMO_PDF" <<'PDF'
%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Contents 4 0 R>>endobj
4 0 obj<</Length 50>>stream
BT /F1 24 Tf 72 700 Td (Airlock Demo) Tj ET
endstream
endobj
xref
0 5
trailer<</Size 5/Root 1 0 R>>
startxref
9
%%EOF
PDF

export PATH="${PATH:-}"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [[ -s "$NVM_DIR/nvm.sh" ]]; then
  # shellcheck disable=SC1090
  . "$NVM_DIR/nvm.sh"
fi

stop_airlock_containers() {
  docker rm -f $(docker ps -q --filter label=app.airlock.managed) 2>/dev/null || true
}

cd "$ROOT"
mkdir -p "$MEDIA_DIR"
stop_airlock_containers

if ! docker image inspect airlock/sandbox:latest >/dev/null 2>&1; then
  log "Building sandbox image..."
  pnpm sandbox:build
fi

if [[ "${SKIP_UI_BUILD:-0}" != "1" ]]; then
  log "Building Electron shell..."
  pnpm --filter @airlock/core build
  pnpm --filter @airlock/ui build
else
  log "SKIP_UI_BUILD=1"
fi

log "Starting Xvfb :${DISPLAY_NUM} (${GEOM})..."
Xvfb ":${DISPLAY_NUM}" -screen 0 "${GEOM}" >/tmp/airlock-capture-xvfb.log 2>&1 &
XVFB_PID=$!
export DISPLAY=":${DISPLAY_NUM}"
sleep 1

rm -f "$PID_FILE"
: >"$ELECTRON_LOG"

log "Launching Electron (idle) with capturePage diagnostics..."
(
  cd "$ROOT/packages/ui"
  export AIRLOCK_DEMO_CAPTURE=1
  export AIRLOCK_DEMO_CAPTURE_DIR="$MEDIA_DIR"
  export NODE_ENV=production
  exec pnpm exec electron --disable-gpu .
) >>"$ELECTRON_LOG" 2>&1 &
ELECTRON_PID=$!

for _ in $(seq 1 60); do
  [[ -f "$PID_FILE" ]] && ELECTRON_PID="$(cat "$PID_FILE")" && break
  sleep 0.5
done
[[ -f "$PID_FILE" ]] || {
  log "FAIL: Electron main PID file missing"
  exit 1
}
ELECTRON_PID="$(cat "$PID_FILE")"

for _ in $(seq 1 60); do
  [[ -f "$MEDIA_DIR/session-home-idle.png" ]] && break
  sleep 0.5
done
verify_capture "$MEDIA_DIR/session-home-idle.png" 40000 0.04

log "Opening demo PDF (second instance)..."
(
  cd "$ROOT/packages/ui"
  NODE_ENV=production pnpm exec electron --disable-gpu . "$DEMO_PDF"
) >>"$ELECTRON_LOG" 2>&1 || true

for _ in $(seq 1 120); do
  [[ -f "$MEDIA_DIR/session-vnc-active.png" ]] && break
  sleep 1
done
verify_capture "$MEDIA_DIR/session-vnc-active.png" 80000 0.12

log "Recording GIF frames via capturePage..."
frame=0
while [[ "$frame" -lt 16 ]]; do
  frame=$((frame + 1))
  out="$FRAMES_DIR/frame-$(printf '%03d' "$frame").png"
  request_capture "$out"
  sleep 1
done

log "Destroy workspace → Analyze..."
WID="$(xdotool search --name 'Airlock' 2>/dev/null | head -1 || true)"
[[ -n "$WID" ]] || {
  log "FAIL: no Airlock window for clicks"
  exit 1
}
xdotool windowactivate "$WID" 2>/dev/null || true
xdotool mousemove --window "$WID" 1280 52 click 1
sleep 6
xdotool mousemove --window "$WID" 700 640 click 1
sleep 8
request_capture "$MEDIA_DIR/session-analysis-export.png"
verify_capture "$MEDIA_DIR/session-analysis-export.png" 40000 0.04

kill "$ELECTRON_PID" 2>/dev/null || true
ELECTRON_PID=""

log "Building demo.gif..."
PALETTE="$MEDIA_DIR/demo-palette.png"
ffmpeg -y -framerate 6 -i "$FRAMES_DIR/frame-%03d.png" -vf "scale=960:-1:flags=lanczos,palettegen" "$PALETTE" >/dev/null 2>&1
ffmpeg -y -framerate 6 -i "$FRAMES_DIR/frame-%03d.png" -i "$PALETTE" -lavfi "scale=960:-1:flags=lanczos [x]; [x][1:v] paletteuse" \
  -loop 0 "$MEDIA_DIR/demo.gif" >/dev/null 2>&1
rm -f "$PALETTE"
verify_capture "$MEDIA_DIR/demo.gif" 30000 0.04

log "Sandbox framebuffer still..."
AIRLOCK_VNC_FRAME_PNG="$MEDIA_DIR/sandbox-vnc-evince.png" pnpm sandbox:vnc-frame
verify_capture "$MEDIA_DIR/sandbox-vnc-evince.png" 8000 0.15

stop_airlock_containers

log "Media summary:"
for f in "$MEDIA_DIR"/*.{png,gif}; do
  [[ -f "$f" ]] || continue
  printf '  %s %s\n' "$(basename "$f")" "$(luma_stats "$f")"
done
log "Done."