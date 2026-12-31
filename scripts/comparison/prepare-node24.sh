#!/bin/bash
set -euo pipefail
if [ -z "${NODE24:-}" ]; then
  [ "$(uname -s)-$(uname -m)" = 'Darwin-arm64' ] || { echo 'Provide NODE24=/absolute/path/to/node-v24.15.0' >&2; exit 1; }
  name='node-v24.15.0-darwin-arm64'
  (
    cd ..
    curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "https://nodejs.org/dist/v24.15.0/$name.tar.gz" -o "$name.tar.gz"
    echo "372331b969779ab5d15b949884fc6eaf88d5afe87bde8ba881d6400b9100ffc4  $name.tar.gz" | shasum -a 256 -c -
    tar xzf "$name.tar.gz" "$name/bin/node"
  )
  NODE24="$(cd .. && pwd)/$name/bin/node"
fi
test "$("$NODE24" -v)" = v24.15.0
export NODE24
