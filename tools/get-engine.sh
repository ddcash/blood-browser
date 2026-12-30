#!/bin/sh
# Puts the newest stable Chromium engine (CEF, from its official builds) in out/engine.
# Usage: tools/get-engine.sh [linux64|linuxarm64]
set -eu
cd "$(dirname "$0")/.."
platform=${1:-linux64}
site=https://cef-builds.spotifycdn.com
mkdir -p out
curl -fsSL "$site/index.json" -o out/index.json
set -- $(python3 - "$platform" <<'PY'
import json, sys
builds = json.load(open("out/index.json"))[sys.argv[1]]["versions"]
number = lambda v: [int(n) for n in v["chromium_version"].split(".")]
for v in sorted(builds, key=number, reverse=True):
    if v.get("channel") == "stable":
        for f in v["files"]:
            if f["type"] == "minimal":
                print(f["name"], f["sha1"])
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
rm -rf out/unpacked out/engine.tar out/index.json
