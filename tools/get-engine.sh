#!/bin/sh
# Puts the newest stable Chromium engine (CEF, from its official builds) in out/engine.
# Usage: tools/get-engine.sh [linux64|linuxarm64|windows64]
set -eu
cd "$(dirname "$0")/.."
case "$(uname -s)" in MINGW* | MSYS*) here=windows64 ;; *) here=linux64 ;; esac
platform=${1:-$here}
site=https://cef-builds.spotifycdn.com
mkdir -p out
curl -fsSL "$site/index.json" -o out/index.json
set -- $($(command -v python3 || command -v python) - "$platform" <<'PY'
import json, sys
builds = json.load(open("out/index.json"))[sys.argv[1]]["versions"]
number = lambda v: [int(n) for n in v["chromium_version"].split(".")]
for v in sorted(builds, key=number, reverse=True):
    if v.get("channel") == "stable":
        for f in v["files"]:
            if f["type"] == "minimal":
                sys.stdout.write(f["name"] + " " + f["sha1"])
                raise SystemExit
raise SystemExit("no stable build for " + sys.argv[1])
PY
)
echo "Getting $1"
curl -fsSL "$site/$(printf %s "$1" | sed 's/+/%2B/g')" -o out/engine.tar
echo "$2  out/engine.tar" | sha1sum -c -
rm -rf out/engine out/unpacked
mkdir -p out/engine out/unpacked
tar -xf out/engine.tar -C out/unpacked --strip-components=1
cp -r out/unpacked/Release/. out/unpacked/Resources/. out/engine/
if [ -f out/engine/bootstrap.exe ]; then
  # CEF's own starter sets up the sandbox on Windows, then opens blood-browser.dll.
  mv out/engine/bootstrap.exe out/blood-browser.exe
  cp out/engine/chrome_elf.dll out/chrome_elf.dll
  rm -f out/engine/bootstrapc.exe out/engine/*.lib
fi
rm -rf out/unpacked out/engine.tar out/index.json
