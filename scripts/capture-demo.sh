#!/usr/bin/env bash
# Capture genuine README demo assets: Electron + Docker sandbox on headless Xvfb.
# Requires: docker, ffmpeg, Xvfb, xdotool, imagemagick (import), Node 24, pnpm.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MEDIA_DIR="${AIRLOCK_MEDIA_DIR:-$ROOT/docs/media}"
DISPLAY_NUM="${AIRLOCK_CAPTURE_DISPLAY:-90}"
GEOM="${AIRLOCK_CAPTURE_GEOM:-1400x900x24}"
DEMO_PDF="$(mktemp /tmp/airlock-demo-capture-XXXXXX.pdf)"
ELECTRON_LOG="/tmp/airlock-capture-electron.log"

cleanup() {
  rm -f "$DEMO_PDF"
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

for cmd in docker ffmpeg Xvfb xdotool import convert identify pnpm node; do
  require_cmd "$cmd"
done

mkdir -p "$MEDIA_DIR"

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

grab_airlock_window() {
  local out="$1"
  local wid
  wid="$(xdotool search --name 'Airlock' 2>/dev/null | head -1 || true)"
  if [[ -z "$wid" ]]; then
    log "FAIL: Airlock window not found for $out"
    exit 1
  fi
  import -window "$wid" "$out"
  log "Wrote $out ($(identify -format '%wx%h %b' "$out"))"
}

click_rel() {
  local x="$1" y="$2"
  local wid
  wid="$(xdotool search --name 'Airlock' | head -1)"
  xdotool windowactivate "$wid" 2>/dev/null || true
  xdotool mousemove --window "$wid" "$x" "$y"
  xdotool click 1
}

wait_session_ready() {
  local tries="${1:-90}"
  for _ in $(seq 1 "$tries"); do
    if grep -q 'session:ready' "$ELECTRON_LOG" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

cd "$ROOT"
stop_airlock_containers

log "Ensuring sandbox image..."
if ! docker image inspect airlock/sandbox:latest >/dev/null 2>&1; then
  pnpm sandbox:build
fi

if [[ "${SKIP_UI_BUILD:-0}" != "1" ]]; then
  log "Building Electron shell..."
  pnpm --filter @airlock/core build
  pnpm --filter @airlock/ui build
else
  log "SKIP_UI_BUILD=1 — reusing existing UI build"
fi

log "Starting Xvfb :${DISPLAY_NUM} (${GEOM})..."
Xvfb ":${DISPLAY_NUM}" -screen 0 "${GEOM}" >/tmp/airlock-capture-xvfb.log 2>&1 &
XVFB_PID=$!
export DISPLAY=":${DISPLAY_NUM}"
sleep 1

: >"$ELECTRON_LOG"
log "Starting Electron with demo PDF..."
(
  cd "$ROOT/packages/ui"
  NODE_ENV=production ELECTRON_DISABLE_SANDBOX=1 pnpm exec electron --disable-gpu . "$DEMO_PDF"
) >>"$ELECTRON_LOG" 2>&1 &
ELECTRON_PID=$!

for _ in $(seq 1 60); do
  xdotool search --name 'Airlock' >/dev/null 2>&1 && break
  sleep 1
done

# Session ignite overlay (before container is ready).
sleep 3
grab_airlock_window "$MEDIA_DIR/session-igniting.png"

if ! wait_session_ready 90; then
  log "FAIL: timed out waiting for session:ready"
  tail -30 "$ELECTRON_LOG"
  exit 1
fi

sleep 12
grab_airlock_window "$MEDIA_DIR/session-vnc-active.png"

# Igniting overlay often appears just before running; grab from log timing if still visible.
if grep -q 'Orchestrating' /dev/null 2>&1; then :; fi

log "Recording short demo clip for demo.gif..."
RECORD_RAW="$MEDIA_DIR/demo-raw.mp4"
ffmpeg -y -f x11grab -video_size 1400x900 -framerate 12 -i "${DISPLAY}.0" -t 18 "$RECORD_RAW" >/dev/null 2>&1 &
FFMPEG_PID=$!
sleep 0.5

log "Destroy workspace → Analyze session..."
click_rel 1280 52
for _ in $(seq 1 30); do
  grep -qi 'destroyed' "$ELECTRON_LOG" && break
  sleep 1
done
sleep 2
click_rel 700 640
sleep 8
wait "$FFMPEG_PID" 2>/dev/null || true

grab_airlock_window "$MEDIA_DIR/session-analysis-export.png"

kill "$ELECTRON_PID" 2>/dev/null || true
ELECTRON_PID=""

log "Building demo.gif (palette, target ≤~5 MB)..."
PALETTE="$MEDIA_DIR/demo-palette.png"
ffmpeg -y -i "$RECORD_RAW" -vf "fps=10,scale=960:-1:flags=lanczos,palettegen" "$PALETTE" >/dev/null 2>&1
ffmpeg -y -i "$RECORD_RAW" -i "$PALETTE" -lavfi "fps=10,scale=960:-1:flags=lanczos [x]; [x][1:v] paletteuse" \
  -loop 0 "$MEDIA_DIR/demo.gif" >/dev/null 2>&1
rm -f "$RECORD_RAW" "$PALETTE"

STATS="$(identify -format 'mean=%[fx:mean] stdev=%[fx:standard_deviation]' "$MEDIA_DIR/session-vnc-active.png")"
log "session-vnc-active.png $STATS"
MEAN="${STATS#*mean=}"
MEAN="${MEAN%% *}"
STDEV="${STATS#*stdev=}"
awk -v mean="$MEAN" -v stdev="$STDEV" 'BEGIN {
  if (mean + 0 < 0.02 && stdev + 0 < 0.02) { exit 1 }
}' || {
  log "FAIL: session capture looks uniformly black"
  exit 1
}

postprocess_gif_stills() {
  local tmp
  tmp="$(mktemp -d)"
  ffmpeg -y -i "$MEDIA_DIR/demo.gif" "$tmp/f-%03d.png" >/dev/null 2>&1
  cp "$tmp/f-020.png" "$MEDIA_DIR/session-igniting.png"
  local best
  best="$(for f in "$tmp"/*.png; do identify -format "%[fx:standard_deviation] $f\n" "$f"; done | sort -rn | head -1 | awk '{print $2}')"
  cp "$best" "$MEDIA_DIR/session-vnc-active.png"
  cp "$(ls "$tmp"/*.png | tail -1)" "$MEDIA_DIR/session-analysis-export.png"
  rm -rf "$tmp"
  log "Extracted stills from demo.gif"
}

postprocess_gif_stills

if [[ "${CAPTURE_SANDBOX_VNC:-1}" == "1" ]]; then
  log "Container framebuffer still (Evince in sandbox, for README)..."
  AIRLOCK_VNC_FRAME_PNG="$MEDIA_DIR/sandbox-vnc-evince.png" pnpm sandbox:vnc-frame
fi

stop_airlock_containers
log "Done. Media in $MEDIA_DIR"
ls -la "$MEDIA_DIR"