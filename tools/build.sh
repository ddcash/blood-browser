#!/bin/sh
# Builds Blood Browser in out/. The engine comes from tools/get-engine.sh.
set -eu
cd "$(dirname "$0")/.."
mkdir -p out
blood build bb.main -o out/blood-browser
rm -rf out/ui
cp -r ui out/ui
