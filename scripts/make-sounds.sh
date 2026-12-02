#!/usr/bin/env bash
# Renders the app's sound family with earshot (https://github.com/Leonxlnx/earshot, MIT): every sound is one
# command, quiet (-26 LUFS) and short, from the same catalogue so they sound related.
#   earshot lives in its own venv:  python -m venv ~/earshot-venv && ~/earshot-venv/Scripts/pip install earshot
#   bash scripts/make-sounds.sh
set -euo pipefail
EARSHOT="${EARSHOT:-$HOME/earshot-venv/Scripts/earshot.exe}"
OUT="$(cd "$(dirname "$0")/.." && pwd)/apps/windows/Assets/Sounds"
LUFS="${LUFS:--26}"
mkdir -p "$OUT"

make() { # name, catalogue id, seconds (kept short: these are interface sounds, not music)
  "$EARSHOT" make --sound "$2" --dur "$3" --lufs "$LUFS" -o "$OUT/$1.wav" >/dev/null
  echo "$1  <-  $2  ($3s)"
}

make send        send/lift       0.18   # you pressed Send
make receive     receive/drop    0.25   # the first words arrive
make done        success/done    0.55   # the reply finished
make error       error/fall      0.40   # something failed
make newchat     open/lift       0.35   # a fresh conversation
make model       toggle/up       0.15   # a model was chosen
make steer       next/step       0.20   # a note went into the running reply
make stop        close/drop      0.30   # a reply was stopped
make copy        tick/wood       0.10   # copied to the clipboard
make bot         notify/lift     0.45   # a bot's chat opened
make connected   notify/pair     0.55   # the bridge is reachable
make lost        warning/pulse   0.50   # the bridge went away
make attention   notify/single   0.50   # Hermes needs an answer from you
