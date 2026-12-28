#!/usr/bin/env bash
# Builds prima-video for this Linux machine's architecture in Docker and copies it to <out>.
# Dependencies stay in the cache folder, so the next build only compiles what changed.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:?usage: build-linux.sh <out-dir> [cache-dir]}"
CACHE="${2:-$HOME/.cache/prima-video-build}"

mkdir -p "$OUT" "$CACHE"
docker build -t prima-video-build - < "$HERE/Dockerfile"
docker run --rm --user "$(id -u):$(id -g)" -v "$HERE":/src:ro -v "$(cd "$CACHE" && pwd)":/cargo prima-video-build
cp "$CACHE/target/release/prima-video" "$OUT/prima-video"
