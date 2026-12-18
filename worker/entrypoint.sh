#!/usr/bin/env bash
# Boot order: Xvfb → fluxbox → PulseAudio virtual devices → x11vnc + noVNC → Node control server.
set -euo pipefail

: "${WORKER_SECRET:?WORKER_SECRET must be set}"
export DISPLAY="${DISPLAY:-:99}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-$(id -un)}"
SCREEN_GEOMETRY="${SCREEN_GEOMETRY:-1280x800x24}"
PROFILE_DIR="${BROWSER_PROFILE_DIR:-/data/browser-profile}"
DISPLAY_NUM="${DISPLAY#:}"

mkdir -p "$XDG_RUNTIME_DIR" "$PROFILE_DIR" "${ARTIFACT_DIR:-/data/artifacts}"
chmod 700 "$XDG_RUNTIME_DIR"

# A container restart leaves stale X and Chromium locks behind; both refuse to start on them.
rm -f "/tmp/.X${DISPLAY_NUM}-lock" "/tmp/.X11-unix/X${DISPLAY_NUM}"
rm -f "$PROFILE_DIR/SingletonLock" "$PROFILE_DIR/SingletonSocket" "$PROFILE_DIR/SingletonCookie"

echo "[entrypoint] Xvfb $DISPLAY ($SCREEN_GEOMETRY)"
Xvfb "$DISPLAY" -screen 0 "$SCREEN_GEOMETRY" -nolisten tcp &
for _ in $(seq 1 100); do
  xdpyinfo -display "$DISPLAY" >/dev/null 2>&1 && break
  sleep 0.1
done
xdpyinfo -display "$DISPLAY" >/dev/null 2>&1 || { echo "[entrypoint] Xvfb did not start" >&2; exit 1; }

fluxbox >/tmp/fluxbox.log 2>&1 &

echo "[entrypoint] PulseAudio virtual devices"
pulseaudio --start --exit-idle-time=-1 --disallow-exit --log-target=stderr
for _ in $(seq 1 50); do pactl info >/dev/null 2>&1 && break; sleep 0.1; done
# meet_sink: Chromium plays the meeting into it; meet_sink.monitor carries that audio for capture.
pactl load-module module-null-sink sink_name=meet_sink sink_properties=device.description=MeetAudio >/dev/null
# silent_mic: a source that only ever carries silence, so even an unmuted mic cannot echo the call.
pactl load-module module-null-sink sink_name=silence sink_properties=device.description=Silence >/dev/null
pactl load-module module-remap-source master=silence.monitor source_name=silent_mic source_properties=device.description=SilentMic >/dev/null
pactl set-default-sink meet_sink
pactl set-default-source silent_mic

echo "[entrypoint] x11vnc + noVNC on :6080"
VNC_ARGS=(-display "$DISPLAY" -forever -shared -rfbport 5900 -localhost -quiet -noxdamage)
if [[ -n "${VNC_PASSWORD:-}" ]]; then
  mkdir -p "$HOME/.vnc"
  x11vnc -storepasswd "$VNC_PASSWORD" "$HOME/.vnc/passwd" >/dev/null
  VNC_ARGS+=(-rfbauth "$HOME/.vnc/passwd")
else
  echo "[entrypoint] WARNING: VNC_PASSWORD unset; anyone reaching :6080 controls the signed-in browser" >&2
  VNC_ARGS+=(-nopw)
fi
x11vnc "${VNC_ARGS[@]}" >/tmp/x11vnc.log 2>&1 &
websockify --web /usr/share/novnc 6080 localhost:5900 >/tmp/websockify.log 2>&1 &

echo "[entrypoint] control server on :${PORT:-8790}"
cd /app
exec node dist/index.js
