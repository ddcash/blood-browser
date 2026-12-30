#!/bin/sh
# Builds Blood Browser in out/. The engine comes from tools/get-engine.sh.
set -eu
cd "$(dirname "$0")/.."
mkdir -p out
case "$(uname -s)" in
  MINGW* | MSYS*) blood build bb --emit cdylib -o out/blood-browser.dll ;;
  *) blood build bb.main -o out/blood-browser ;;
esac
rm -rf out/ui
cp -r ui out/ui
