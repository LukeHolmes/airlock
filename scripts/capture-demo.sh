#!/usr/bin/env bash
# Capture README demo assets: Electron capturePage + Docker sandbox on headless Xvfb.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MEDIA_DIR="${AIRLOCK_MEDIA_DIR:-$ROOT/docs/media}"
DISPLAY_NUM="${AIRLOCK_CAPTURE_DISPLAY:-90}"
GEOM="${AIRLOCK_CAPTURE_GEOM:-1920x1080x24}"
CAPTURE_FPS="${AIRLOCK_CAPTURE_FPS:-3}"
DEMO_PDF="$(mktemp /tmp/airlock-demo-capture-XXXXXX.pdf)"
FRAMES_DIR="$(mktemp -d /tmp/airlock-demo-frames-XXXXXX)"
ELECTRON_LOG="/tmp/airlock-capture-electron.log"
PID_FILE="/tmp/airlock-demo-electron.pid"
SIGNAL_FILE="/tmp/airlock-demo-capture-out"

FRAME=0
SLEEP_SEC="$(awk -v fps="$CAPTURE_FPS" 'BEGIN { printf "%.4f", 1/fps }')"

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
  for _ in $(seq 1 40); do
    [[ -f "$out" ]] && return 0
    sleep 0.15
  done
  log "FAIL: capture timed out for $out"
  exit 1
}

capture_frame() {
  FRAME=$((FRAME + 1))
  request_capture "$FRAMES_DIR/frame-$(printf '%03d' "$FRAME").png"
}

capture_sleep() {
  sleep "$SLEEP_SEC"
  capture_frame
}

window_click() {
  local x="$1" y="$2"
  local wid
  wid="$(xdotool search --name 'Airlock' 2>/dev/null | head -1 || true)"
  [[ -n "$wid" ]] || {
    log "FAIL: no Airlock window"
    exit 1
  }
  xdotool windowactivate "$wid" 2>/dev/null || true
  xdotool mousemove --window "$wid" "$x" "$y"
  xdotool click 1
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

count_unique_frames() {
  md5sum "$FRAMES_DIR"/*.png | awk '{print $1}' | sort -u | wc -l
}

cd "$ROOT"
mkdir -p "$MEDIA_DIR"
stop_airlock_containers

if ! docker image inspect airlock/sandbox:latest >/dev/null 2>&1; then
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
FRAME=0

log "Launching Electron (idle); GIF at ${CAPTURE_FPS} fps via capturePage..."
(
  cd "$ROOT/packages/ui"
  export AIRLOCK_DEMO_CAPTURE=1
  export AIRLOCK_DEMO_CAPTURE_DIR="$MEDIA_DIR"
  export NODE_ENV=production
  exec pnpm exec electron --disable-gpu .
) >>"$ELECTRON_LOG" 2>&1 &
ELECTRON_PID=$!

for _ in $(seq 1 60); do
  [[ -f "$PID_FILE" ]] && break
  sleep 0.5
done
ELECTRON_PID="$(cat "$PID_FILE")"

for _ in $(seq 1 60); do
  [[ -f "$MEDIA_DIR/session-home-idle.png" ]] && break
  sleep 0.5
done

capture_frame
capture_sleep
capture_sleep

log "Opening demo PDF..."
(
  cd "$ROOT/packages/ui"
  NODE_ENV=production pnpm exec electron --disable-gpu . "$DEMO_PDF"
) >>"$ELECTRON_LOG" 2>&1 || true

SESSION_STILL_FRAME=""
deadline=$((SECONDS + 50))
while [[ "$SECONDS" -lt "$deadline" ]]; do
  capture_sleep
  if grep -q 'session:ready' "$ELECTRON_LOG" && [[ -z "$SESSION_STILL_FRAME" ]]; then
  for _ in 1 2 3; do
  capture_sleep
  done
  SESSION_STILL_FRAME=$FRAME
  fi
  [[ -n "$SESSION_STILL_FRAME" ]] && [[ "$((SECONDS))" -gt $((deadline - 20)) ]] && break
done
[[ -n "$SESSION_STILL_FRAME" ]] || {
  log "FAIL: session never became ready"
  exit 1
}

log "Side panel: scroll and plain-text acknowledgement..."
window_click 1320 520
xdotool click 4
sleep 0.3
window_click 1280 780
for _ in 1 2 3 4 5 6; do
  capture_sleep
done

log "Destroy workspace..."
window_click 1280 52
for _ in 1 2 3 4 5; do
  capture_sleep
done

log "Analyze session..."
window_click 700 640
for _ in 1 2 3 4 5 6; do
  capture_sleep
done

cp "$FRAMES_DIR/frame-$(printf '%03d' "$FRAME").png" "$MEDIA_DIR/session-analysis-export.png"
cp "$FRAMES_DIR/frame-003.png" "$MEDIA_DIR/session-home-idle.png"
cp "$FRAMES_DIR/frame-$(printf '%03d' "$SESSION_STILL_FRAME").png" "$MEDIA_DIR/session-vnc-active.png"

UNIQUE="$(count_unique_frames)"
log "Captured $FRAME GIF frames; unique md5: $UNIQUE"
if [[ "$UNIQUE" -lt 8 ]]; then
  log "FAIL: need at least 8 visually distinct frames (got $UNIQUE)"
  exit 1
fi

kill "$ELECTRON_PID" 2>/dev/null || true
ELECTRON_PID=""

verify_capture "$MEDIA_DIR/session-home-idle.png" 40000 0.04
verify_capture "$MEDIA_DIR/session-vnc-active.png" 80000 0.12
verify_capture "$MEDIA_DIR/session-analysis-export.png" 40000 0.04

log "Building demo.gif (${CAPTURE_FPS} fps)..."
PALETTE="$MEDIA_DIR/demo-palette.png"
SCALE="960:-1"
ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -vf "scale=${SCALE}:flags=lanczos,palettegen" "$PALETTE" >/dev/null 2>&1
ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -i "$PALETTE" \
  -lavfi "scale=${SCALE}:flags=lanczos [x]; [x][1:v] paletteuse" -loop 0 "$MEDIA_DIR/demo.gif" >/dev/null 2>&1
rm -f "$PALETTE"

GIF_BYTES="$(stat -c%s "$MEDIA_DIR/demo.gif")"
if [[ "$GIF_BYTES" -gt 5242880 ]]; then
  log "GIF ${GIF_BYTES}B > 5MB; re-encoding at 720px..."
  ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -vf "scale=720:-1:flags=lanczos,palettegen" "$PALETTE" >/dev/null 2>&1
  ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -i "$PALETTE" \
    -lavfi "scale=720:-1:flags=lanczos [x]; [x][1:v] paletteuse" -loop 0 "$MEDIA_DIR/demo.gif" >/dev/null 2>&1
  rm -f "$PALETTE"
fi
GIF_BYTES="$(stat -c%s "$MEDIA_DIR/demo.gif")"
log "demo.gif size=${GIF_BYTES} bytes frames=$FRAME unique=$UNIQUE"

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