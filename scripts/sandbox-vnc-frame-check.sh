#!/usr/bin/env bash
# Assert the sandbox X root framebuffer is not uniformly black (KasmVNC / headless).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${AIRLOCK_SANDBOX_IMAGE:-airlock/sandbox:latest}"
CONTAINER="airlock-vnc-frame-$$"
TEST_PDF="$(mktemp /tmp/airlock-vnc-frame-XXXXXX.pdf)"

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  rm -f "$TEST_PDF"
}
trap cleanup EXIT

# Minimal valid PDF with visible text (white page + drawing operators).
cat >"$TEST_PDF" <<'PDF'
%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>endobj
4 0 obj<</Length 44>>stream
BT /F1 24 Tf 72 700 Td (Airlock) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
xref
0 6
0000000000 65535 f
0000000009 00000 n
0000000058 00000 n
0000000115 00000 n
0000000300 00000 n
0000000387 00000 n
trailer<</Size 6/Root 1 0 R>>
startxref
459
%%EOF
PDF

echo "[vnc-frame] Ensuring image $IMAGE..."
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  docker build -t "$IMAGE" "$ROOT/packages/sandbox" >/dev/null
fi

echo "[vnc-frame] Starting container..."
docker run -d --name "$CONTAINER" \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  -p "127.0.0.1:0:6901" \
  -v "$TEST_PDF:/home/airlock/workspace/input/target.pdf:ro" \
  -e TARGET_FILE=/home/airlock/workspace/input/target.pdf \
  "$IMAGE" >/dev/null

echo "[vnc-frame] Waiting for target launcher (evince)..."
for _ in $(seq 1 60); do
  if docker exec -u airlock "$CONTAINER" pgrep -x evince >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! docker exec -u airlock "$CONTAINER" pgrep -x evince >/dev/null 2>&1; then
  echo "[vnc-frame] FAIL: evince never started (check 127.0.0.1 VNC wait / launcher)"
  docker logs "$CONTAINER" 2>&1 | tail -40
  docker exec -u airlock "$CONTAINER" cat /tmp/target.log 2>/dev/null || true
  exit 1
fi

sleep 2

STATS="$(
  docker exec -u airlock "$CONTAINER" sh -c \
    'DISPLAY=:1 import -window root /tmp/airlock-root.png \
      && magick /tmp/airlock-root.png -format "mean=%[fx:mean] stdev=%[fx:standard_deviation]" info:'
)"

echo "[vnc-frame] Frame stats: $STATS"
MEAN="$(echo "$STATS" | sed -n 's/.*mean=\([0-9.]*\).*/\1/p')"
STDEV="$(echo "$STATS" | sed -n 's/.*stdev=\([0-9.]*\).*/\1/p')"

if [[ -z "$MEAN" || -z "$STDEV" ]]; then
  echo "[vnc-frame] FAIL: could not parse ImageMagick stats"
  exit 1
fi

# Uniform black: mean≈0 and negligible variance.
awk -v mean="$MEAN" -v stdev="$STDEV" 'BEGIN {
  if (mean + 0 < 0.02 && stdev + 0 < 0.02) { exit 1 }
  exit 0
}' || {
  echo "[vnc-frame] FAIL: root window still uniformly black (mean=$MEAN stdev=$STDEV)"
  exit 1
}

OUT="${AIRLOCK_VNC_FRAME_PNG:-}"
if [[ -n "$OUT" ]]; then
  docker exec -u airlock "$CONTAINER" cat /tmp/airlock-root.png >"$OUT"
  echo "[vnc-frame] Wrote capture: $OUT"
fi

echo "[vnc-frame] PASS: non-black desktop frame detected"