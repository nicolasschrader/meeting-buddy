#!/bin/sh
# Builds the helpers and runs the probe; results go to a folder outside the repo.   run.sh OUT_DIR [hand]
# hand: opens a window on this Mac and needs a person with a Google test account.
set -e
[ -n "$1" ] || { echo "usage: run.sh OUT_DIR [hand]" >&2; exit 1; }
mkdir -p "$1"; out=$(cd "$1" && pwd -P); cd "$(dirname "$0")/../.."
case "$out/" in "$(pwd -P)"/*|"$(pwd)"/*) echo "OUT_DIR has to be outside the repo" >&2; exit 1;; esac
probe=probes/meet-window; native=app/native; bin=$out/bin; mkdir -p "$bin"
electron=node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
[ -x "$electron" ] || node node_modules/electron/install.js
build() { o=$1; shift; [ "$bin/$o" -nt "$1" ] || xcrun swiftc -O -target arm64-apple-macos14.4 "$@" -o "$bin/$o"; }
plist() { printf '%s' "-Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker $native/$1/Info.plist"; }
build yogurt-audio $native/yogurt-audio/main.swift $(plist yogurt-audio) 2>"$out/build-audio.txt" & a=$!
build yogurt-mac $native/yogurt-mac/main.swift $native/yogurt-mac/Clipboard.swift $(plist yogurt-mac) 2>"$out/build-mac.txt" & b=$!
build audio-processes $probe/audio-processes.swift & c=$!
build webkit-probe $probe/webkit.swift & d=$!
build capture-own $native/yogurt-mac/tests/CaptureOwnWindow.swift & e=$!
for p in $a $b $c $d $e; do wait $p; done
part() { mkdir -p "$out/$1"; PROBE_HELPERS="$bin" PROBE_OUT="$out/$1" "$electron" $probe "$1" >"$out/$1.jsonl" 2>"$out/$1.err"; }
python3 -c 'import sys,wave,struct,math
w=wave.open(sys.argv[1],"wb");w.setnchannels(1);w.setsampwidth(2);w.setframerate(48000)
w.writeframes(b"".join(struct.pack("<h",int(6000*math.sin(2*math.pi*1320*i/48000))) for i in range(48000*25)))' "$out/control.wav"
if [ "$2" = hand ]; then part hand || echo "ended with $?"; cat "$out/hand.jsonl"; exit 0; fi
afplay -v 0.05 "$out/control.wav" & control=$!
part google & a=$!
part permissions & b=$!
part audio & c=$!
"$bin/webkit-probe" $probe/page.html "$bin" >"$out/webkit.jsonl" & d=$!
for p in $a $b $c $d; do wait $p || echo "a part failed, its log says which"; done
kill $control 2>/dev/null || true
# the chat's shield, alone: the watch must see only this capture
(sleep 7 | "$bin/yogurt-mac" screen-watch >"$out/watch.jsonl") & w=$!
"$bin/capture-own" --protected >"$out/chat.jsonl" || echo "capture ended with $?" >>"$out/chat.jsonl"
wait $w
cat "$out/google.jsonl" "$out/permissions.jsonl" "$out/audio.jsonl" "$out/webkit.jsonl" "$out/chat.jsonl"
# the shield's readings, only where they change; on a locked Mac no picture arrives
python3 -c 'import json,sys
p=None
for l in open(sys.argv[1]):
    x=json.loads(l); k=(x["watched"],x["sharing"],x["trusted"])
    if k!=p: print(json.dumps({"part":"chat","what":"screen-watch",**x})); p=k' "$out/watch.jsonl"
ioreg -n Root -d1 | grep -q '"CGSSessionScreenIsLocked" *= *Yes' && locked=true || locked=false
echo "{\"part\":\"chat\",\"what\":\"mac\",\"locked\":$locked}"
