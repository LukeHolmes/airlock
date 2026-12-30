#!/usr/bin/env bash
# Capture README demo assets: Electron capturePage + Docker sandbox on headless Xvfb.
# UI automation uses AIRLOCK_DEMO_CAPTURE=1 DOM selectors (SIGUSR2), not xdotool.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MEDIA_DIR="${AIRLOCK_MEDIA_DIR:-$ROOT/docs/media}"
DISPLAY_NUM="${AIRLOCK_CAPTURE_DISPLAY:-90}"
GEOM="${AIRLOCK_CAPTURE_GEOM:-1920x1080x24}"
CAPTURE_FPS="${AIRLOCK_CAPTURE_FPS:-3}"
DEMO_PDF="$(mktemp /tmp/airlock-demo-capture-XXXXXX.pdf)"
FRAMES_DIR="$(mktemp -d /tmp/airlock-demo-frames-XXXXXX)"
STAGING_MEDIA="$(mktemp -d /tmp/airlock-demo-staging-XXXXXX)"
ELECTRON_LOG="/tmp/airlock-capture-electron.log"
PID_FILE="/tmp/airlock-demo-electron.pid"
SIGNAL_FILE="/tmp/airlock-demo-capture-out"
CTL_FILE="/tmp/airlock-demo-ctl.json"
CTL_RESULT="/tmp/airlock-demo-ctl.result"

FRAME=0
SLEEP_SEC="$(awk -v fps="$CAPTURE_FPS" 'BEGIN { printf "%.4f", 1/fps }')"
BASELINE_UNIQUE="${AIRLOCK_DEMO_BASELINE_UNIQUE:-11}"

cleanup() {
  rm -f "$DEMO_PDF" "$PID_FILE"
  rm -rf "$FRAMES_DIR" "$STAGING_MEDIA"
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

for cmd in docker ffmpeg Xvfb convert identify pnpm node; do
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

capture_ticks() {
  local n="$1"
  local i
  for ((i = 0; i < n; i++)); do
    sleep "$SLEEP_SEC"
    capture_frame
  done
}

demo_ctl_ok() {
  node -e '
const fs = require("fs");
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p, "utf8"));
if (!j.ok) {
  console.error(j.error || j);
  process.exit(1);
}
' "$CTL_RESULT"
}

demo_ctl() {
  printf '%s' "$1" >"$CTL_FILE"
  rm -f "$CTL_RESULT"
  kill -USR2 "$ELECTRON_PID"
  local _
  for _ in $(seq 1 400); do
    [[ -f "$CTL_RESULT" ]] && return 0
    sleep 0.05
  done
  log "FAIL: demo ctl timeout ($1)"
  exit 1
}

demo_wait() {
  local testid="$1"
  local timeout_ms="${2:-120000}"
  demo_ctl "{\"cmd\":\"waitFor\",\"testId\":\"${testid}\",\"timeoutMs\":${timeout_ms}}"
  demo_ctl_ok
}

demo_click() {
  local testid="$1"
  demo_ctl "{\"cmd\":\"click\",\"testId\":\"${testid}\"}"
  demo_ctl_ok
}

demo_open_file() {
  local file_path="$1"
  local payload
  payload="$(node -e 'console.log(JSON.stringify({cmd:"openFile",path:process.argv[1]}))' "$file_path")"
  demo_ctl "$payload"
  demo_ctl_ok
}

demo_is_visible() {
  local testid="$1"
  demo_ctl "{\"cmd\":\"isVisible\",\"testId\":\"${testid}\"}"
  node -e '
const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
process.exit(j.ok && j.visible ? 0 : 1);
' "$CTL_RESULT"
}

demo_wait_with_captures() {
  local testid="$1"
  local timeout_ms="${2:-120000}"
  local deadline=$((SECONDS + timeout_ms / 1000))
  while [[ "$SECONDS" -lt "$deadline" ]]; do
    capture_ticks 1
    if demo_is_visible "$testid"; then
      log "UI ready: ${testid}"
      return 0
    fi
  done
  log "FAIL: timed out waiting for ${testid}"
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

count_unique_frames() {
  md5sum "$FRAMES_DIR"/*.png | awk '{print $1}' | sort -u | wc -l
}

build_gif() {
  local dest="$1"
  local palette="${dest%.gif}-palette.png"
  local scale="${2:-960:-1}"
  ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -vf "scale=${scale}:flags=lanczos,palettegen" "$palette" >/dev/null 2>&1
  ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -i "$palette" \
    -lavfi "scale=${scale}:flags=lanczos [x]; [x][1:v] paletteuse" -loop 0 "$dest" >/dev/null 2>&1
  rm -f "$palette"
  local bytes
  bytes="$(stat -c%s "$dest")"
  if [[ "$bytes" -gt 5242880 ]]; then
    log "GIF ${bytes}B > 5MB; re-encoding at 720px..."
    ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -vf "scale=720:-1:flags=lanczos,palettegen" "$palette" >/dev/null 2>&1
    ffmpeg -y -framerate "$CAPTURE_FPS" -i "$FRAMES_DIR/frame-%03d.png" -i "$palette" \
      -lavfi "scale=720:-1:flags=lanczos [x]; [x][1:v] paletteuse" -loop 0 "$dest" >/dev/null 2>&1
    rm -f "$palette"
  fi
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

rm -f "$PID_FILE" "$CTL_RESULT"
: >"$ELECTRON_LOG"
FRAME=0

log "Launching Electron; DOM demo ctl + ${CAPTURE_FPS} fps capturePage..."
(
  cd "$ROOT/packages/ui"
  export AIRLOCK_DEMO_CAPTURE=1
  export AIRLOCK_DEMO_CAPTURE_DIR="$STAGING_MEDIA"
  export NODE_ENV=production
  exec pnpm exec electron --disable-gpu .
) >>"$ELECTRON_LOG" 2>&1 &
ELECTRON_PID=$!

for _ in $(seq 1 60); do
  [[ -f "$PID_FILE" ]] && break
  sleep 0.5
done
ELECTRON_PID="$(cat "$PID_FILE")"

demo_wait_with_captures home-idle 60000
capture_ticks 2

log "Opening demo PDF via demo IPC..."
demo_open_file "$DEMO_PDF"
capture_ticks 2

log "Waiting for sealed session + KasmVNC + side panel..."
demo_wait_with_captures session-sealed-badge 120000
capture_ticks 3
SESSION_STILL_FRAME=$FRAME

demo_wait_with_captures vnc-iframe 90000
capture_ticks 3

demo_wait_with_captures nutrition-label-panel 90000
demo_wait_with_captures plain-text-export-panel 90000
capture_ticks 2

log "Plain-text export acknowledgement..."
demo_click plain-text-export-ack
capture_ticks 4

log "Destroy workspace..."
demo_click destroy-workspace
demo_wait_with_captures session-destroyed-idle 90000
capture_ticks 4

log "Analyze session..."
demo_click analyze-session
demo_wait_with_captures session-analysis-modal 60000
capture_ticks 8

ANALYSIS_STILL_FRAME=$FRAME
cp "$FRAMES_DIR/frame-$(printf '%03d' "$SESSION_STILL_FRAME").png" "$STAGING_MEDIA/session-vnc-active.png"
cp "$FRAMES_DIR/frame-$(printf '%03d' "$ANALYSIS_STILL_FRAME").png" "$STAGING_MEDIA/session-analysis-export.png"
cp "$FRAMES_DIR/frame-003.png" "$STAGING_MEDIA/session-home-idle.png"

UNIQUE="$(count_unique_frames)"
log "Captured $FRAME GIF frames; unique md5: $UNIQUE"
if [[ "$UNIQUE" -lt 8 ]]; then
  log "FAIL: need at least 8 visually distinct frames (got $UNIQUE)"
  exit 1
fi

kill "$ELECTRON_PID" 2>/dev/null || true
ELECTRON_PID=""

build_gif "$STAGING_MEDIA/demo.gif"

VNC_MD5="$(md5sum "$STAGING_MEDIA/session-vnc-active.png" | awk '{print $1}')"
ANALYSIS_MD5="$(md5sum "$STAGING_MEDIA/session-analysis-export.png" | awk '{print $1}')"
GIF_BYTES="$(stat -c%s "$STAGING_MEDIA/demo.gif")"

REPLACE_MEDIA=0
if [[ "$UNIQUE" -gt "$BASELINE_UNIQUE" ]]; then
  REPLACE_MEDIA=1
fi
if [[ "$ANALYSIS_MD5" != "$VNC_MD5" ]]; then
  REPLACE_MEDIA=1
fi

if [[ "$REPLACE_MEDIA" -eq 1 ]]; then
  log "Promoting staging media (unique=$UNIQUE baseline=$BASELINE_UNIQUE, analysis≠vnc still)."
  cp "$STAGING_MEDIA"/*.{png,gif} "$MEDIA_DIR/"
else
  log "Keeping committed docs/media (unique=$UNIQUE baseline=$BASELINE_UNIQUE; analysis still matches vnc=$VNC_MD5)."
fi

verify_capture "$MEDIA_DIR/session-home-idle.png" 40000 0.04
verify_capture "$MEDIA_DIR/session-vnc-active.png" 80000 0.12
verify_capture "$MEDIA_DIR/session-analysis-export.png" 40000 0.04

log "Building demo.gif stats from promoted or existing file..."
GIF_BYTES="$(stat -c%s "$MEDIA_DIR/demo.gif")"
log "demo.gif size=${GIF_BYTES} bytes captured_frames=$FRAME captured_unique=$UNIQUE promoted=${REPLACE_MEDIA}"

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