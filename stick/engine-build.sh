#!/bin/bash
# Builds the light engine for the stick: engine-build.sh ENGINE_SOURCE OUT PROFILE
# Needs Blood 0.0.21, clang-18 and lld for ARM64 (ARM_CLANG names a wrapper with --target and --sysroot), about
# 17 GB of memory or swap, and 15 minutes. PROFILE says which code ordinary use needs most. To make one, build with
# BLOOD_PGO_GENERATE=DIR instead of BLOOD_PGO_USE, run bench/pgo/train.mjs of the engine with the result under
# qemu-aarch64 with LLVM_PROFILE_FILE=DIR/%8m.profraw, and merge DIR with llvm-profdata-18.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); out=$(realpath -m "$2"); profile=$(realpath "$3")
cd "$1"
git apply --check "$here/engine.patch" 2>/dev/null && git apply "$here/engine.patch"
export BLOOD_CPU=generic BLOOD_LTO=thin BLOOD_DIRECT_LD=0 BLOOD_QUERY_V2_COLD=1 BLOOD_PGO_USE=$profile
# The engine's own wrapper puts the functions that ordinary use calls next to each other, which saves memory.
export ORDER_CLANG=${ARM_CLANG:?} BLOOD_CC=$PWD/tools/order/clang
blood build pkg/app --release --target linux-arm64 -o "$out"
