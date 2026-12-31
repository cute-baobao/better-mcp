#!/bin/bash
set -euo pipefail
DRILL_DOCKER_CONTEXT="${DRILL_DOCKER_CONTEXT:-$(docker context show)}"
socket=$(docker context inspect "$DRILL_DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}')
case "$socket" in unix://*) ;; *) echo 'Use a local Docker Unix socket.' >&2; exit 1 ;; esac
img='node@sha256:4e6b70dd6cbfc88c8157ba19aa3d9f9cce6ba4703576d55459e45efcbc9c5f5d'
docker --context "$DRILL_DOCKER_CONTEXT" image inspect "$img" >/dev/null 2>&1 || docker --context "$DRILL_DOCKER_CONTEXT" pull --platform linux/arm64 "$img"
go version
arch=$(docker --context "$DRILL_DOCKER_CONTEXT" info --format '{{.Architecture}}')
case "$arch" in arm64|aarch64) ;; *) echo 'The pinned Linux/ARM64 run needs a native ARM64 host.' >&2; exit 1 ;; esac
drill_dir=$(cd .. && pwd)/drill
rev=284244af63efb109959ccf3cecea0000bad3bfe3
mkdir -p "$drill_dir/src"
curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 "https://codeload.github.com/bc-dunia/mcpdrill/tar.gz/$rev" -o "$drill_dir/src.tar.gz"
tar xzf "$drill_dir/src.tar.gz" -C "$drill_dir/src" --strip-components=1
node check-drill.mjs "$drill_dir/src"
(
  cd "$drill_dir/src"
  export GOTOOLCHAIN=local GOPROXY=https://proxy.golang.org CGO_ENABLED=0 GOOS=linux GOARCH=arm64
  go build -mod=readonly -trimpath -o ../controller ./cmd/server
  go build -mod=readonly -trimpath -o ../worker ./cmd/worker
)
printf '%s\n' "$rev" > "$drill_dir/commit"
export DRILL_DOCKER_CONTEXT DRILL_IMAGE="$img" DRILL_BIN="$drill_dir"
