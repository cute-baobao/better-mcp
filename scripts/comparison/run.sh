#!/bin/bash
set -euo pipefail
case "${1:-quick}" in
  quick|field|steps|first|cold|drill|controls|clients|all) mode="${1:-quick}" ;;
  *) echo 'bash run.sh [quick|field|steps|first|cold|drill|controls|clients|all]' >&2; exit 2 ;;
esac
src=$(cd "$(dirname "$0")" && pwd)
node -e "console.log('Host',process.version,process.platform,process.arch)"
dir=$(mktemp -d "${BENCH_OUT:-${TMPDIR:-/tmp}}/better-mcp-compare.XXXXXXXX")
echo "Results directory: $dir/arena/data"
dest="$dir/arena"
mkdir -p "$dest"/{data,release,extra,inspector,mastra,addons}
cp "$src"/*.mjs "$src"/*.sh "$src"/*.json "$dest/"
cp "$src"/../bench-report.ts "$dest/upstream.ts"
for p in extra inspector mastra addons; do
  cp "$src/$p"/package*.json "$dest/$p/"
  if [ "$p" != inspector ];then cp "$src/$p"/*.mjs "$dest/$p/";fi
done
# Use the reviewed package only. No package from the registry is executed as the candidate.
cp "${BENCH_TGZ:?Set BENCH_TGZ to the verified 0.1.0 archive}" "$dest/fixture.tgz"
cd "$dest"
echo '52b4b6e6121783de8b697ebb39a69a0f4d2a383ffef789c374fb372168136699  fixture.tgz' | shasum -a 256 -c -
tar xzf fixture.tgz -C release
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {writeFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {cpus, totalmem, release} from 'node:os'
const {name,version}=JSON.parse(readFileSync('release/package/package.json'))
assert.equal(name,'@redbao/better-mcp')
assert.equal(version,'0.1.0')
assert.equal(process.version,'v22.24.0')
const fixture={name,version,source:'b0a3eaefef1db7edcf422accb4ff902d7675dd43',
  node:process.version,platform:process.platform,arch:process.arch,release:release(),
  cpu:cpus()[0]?.model,cores:cpus().length,memory:totalmem(),sha256:createHash('sha256').update(readFileSync('fixture.tgz')).digest('hex')}
console.log(fixture)
writeFileSync('data/fixture.json',JSON.stringify(fixture,null,2)+'\n')
JS
for project in . extra addons mastra inspector; do
  if [ "$project" = inspector ] && [[ "$mode" != all && "$mode" != steps && "$mode" != clients ]]; then continue; fi
  if [ "$project" = mastra ] && [[ "$mode" != all && "$mode" != field && "$mode" != controls ]]; then continue; fi
  (cd "$project" && npm ci --ignore-scripts --no-audit --no-fund --prefer-offline)
done
unset INSPECT_QUIET INSPECT_WIRE
node generate.mjs
node --test gate.test.mjs
small=better,sdk2,lovable,tanstack,use,tmcp,prefect
field=better,sdk2,sdk1,fast,use,hono,vercel,mastra,lovable,tanstack,tmcp,prefect
modern=better,sdk2,use,vercel,mastra,lovable,tanstack,tmcp,prefect
if [ "$mode" = quick ]; then
  node probe.mjs plain "$small" data/probes.jsonl
  node run.mjs quick plain "$small" 2400 1
  node gate.mjs data/quick > data/quick.medians.json
fi
if [ "$mode" = field ] || [ "$mode" = all ];then
  node probe.mjs plain,auth,sdk,typed,delay,large "$field" data/probes.jsonl
  node probe.mjs modern "$modern" data/probes.jsonl
  node run.mjs field plain,auth,sdk "$field" 12000 5
  node run.mjs modernField modern "$modern" 12000 5
  node run.mjs typedField typed "$field" 12000 5
  node run.mjs waitField delay "$field" 2400 5
  node run.mjs sizeField large "$field" 4800 5
  for f in field modernField typedField waitField sizeField;do node gate.mjs "data/$f" > "data/$f.medians.json";done
fi
if [ "$mode" = controls ] || [ "$mode" = all ];then
  node probe.mjs plain better,better-drain,better-read,better-node-sdk,better-web,better-hono,sdk2,sdk2-better,sdk2-web,use,use-node-sdk,lovable-route,sdk2-low data/bridgeChecks.jsonl
  node probe.mjs sdk better,better-drain,better-read,better-node-sdk,better-hono,sdk2-low data/bridgeChecks.jsonl
  node run.mjs core plain,auth,sdk default 12000 5
  node run.mjs mirror plain,auth,sdk default 12000 5
  node run.mjs focus plain,auth,sdk,modern better,better-node-sdk,sdk2,lovable,tanstack,lovable-route,use 12000 5
  node run.mjs low plain,sdk,modern better,sdk2,sdk2-low 12000 5
  node split.mjs
  node run.mjs bridge plain better,better-drain,better-read,better-node-sdk,better-web,better-hono,sdk2,sdk2-better,sdk2-web,use,use-node-sdk 12000 5
  node run.mjs bridgeSdk sdk better,better-drain,better-read,better-node-sdk,better-hono 12000 5
  node probe.mjs plain better,sdk2,sdk2-low,lovable,tanstack,use,tmcp data/scaleChecks.jsonl 1
  node probe.mjs plain better,sdk2,sdk2-low,lovable,tanstack,use,tmcp data/scaleChecks.jsonl 100
  node run.mjs tenToOne plain better,sdk2,sdk2-low,lovable,tanstack,use,tmcp 4800 5 1
  node run.mjs tenToHundred plain better,sdk2,sdk2-low,lovable,tanstack,use,tmcp 4800 5 100
  for f in core mirror focus low bridge bridgeSdk tenToOne tenToHundred; do
    node gate.mjs "data/$f" > "data/$f.medians.json"
  done
  node profiles.mjs
fi
if [[ "$mode" = steps || "$mode" = all || "$mode" = drill || "$mode" = cold || "$mode" = clients ]]; then
  node precheck.mjs precheck "$small"
fi
if [[ "$mode" = first || "$mode" = all || "$mode" = clients ]]; then node first.mjs first default 5; fi
if [[ "$mode" = cold || "$mode" = all || "$mode" = clients ]]; then
  source ./prepare-node24.sh
  "$NODE24" cold.mjs cold default 100 10
fi
if [[ "$mode" = steps || "$mode" = all || "$mode" = clients ]]; then
  node steps.mjs steps default 30 10,25,50,100 1
fi
if [ "$mode" = drill ] || [ "$mode" = all ];then
  source ./prepare-drill.sh
  node drill.mjs drill default 3
  node drill.mjs drill50 default 3
fi
node --input-type=module -e "import {collect} from './standards-data.mjs';import {writeFileSync} from 'node:fs';const records=collect();if(Object.keys(records).length)writeFileSync('data/standards.json',JSON.stringify(records,null,2)+'\n')"
echo "Results directory: $dir/arena/data"
