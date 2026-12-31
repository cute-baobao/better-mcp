# Publishing @redbao/better-mcp

[简体中文](./docs/releasing.zh-CN.md)

The [publish workflow](./.github/workflows/publish.yml) verifies stable version tags. A regular release tag pushed on a commit already in `main` can publish automatically. Pull requests and pushes to `main` run [CI](./.github/workflows/ci.yml). The CLI executable remains `better-mcp`.

## Development checkpoints

Keep development on `dev`. Annotated tags with a subject beginning with `Dev checkpoint ` run verification only on push, including reruns. A tag outside `main` also runs verification only. Branch pushes alone never publish a package.

To release a checkpoint, merge its commit into `main` preserving ancestry, wait for CI to pass and verify the exact version is still unpublished. Version 0.1.0 is [already published](https://www.npmjs.com/package/@redbao/better-mcp/v/0.1.0). For a new unpublished version, check out its release commit and review the archive before the maintainer runs these commands.

```sh
tag="v$(node -p 'require("./package.json").version')"
gh workflow run publish.yml --ref "$tag" -f "confirm=$tag"
```

The selected tag must match the confirmation, package version and a commit on `main`. Do not delete, move or recreate an existing checkpoint. Publishing earlier checkpoints is optional.

## Rehearse a 0.1.x upgrade

Use a clean checkout with Node.js 22.18+, pnpm 11.7.0 and trusted local tags for `v0.0.4` and `v0.0.9`. The historical builds run npm lifecycle scripts. Run the following from the project root. Keep the generated reports and archives for review. The upgrade tests check the SHA-512 of each installed local archive against its lock entry.

```sh
set -eu
npm ci
pnpm --dir docs/site install --frozen-lockfile --ignore-scripts
npm run test:api
npm run docs:build
mkdir -p artifacts/validation artifacts/release
npm run test:package -- --out-dir artifacts/release
version=$(node -p 'require("./package.json").version')
file="artifacts/release/redbao-better-mcp-$version.tgz"
npm run test:upgrade -- --from-tags --archive "$file" --report artifacts/validation/upgrade.json
npm run test:edge -- --archive "$file" --report artifacts/validation/edge.json
npm run --silent bench -- --baseline v0.0.9 --calls 12000 --capacity --json > artifacts/validation/bench.json
```

Use a local [workerd binary](./docs/edge.md#reproduce) and [Docker with cgroup v2](./docs/bench.md#capacity-is-a-separate-test). For later patches also compare against the immediately preceding trusted tag. Review the [compatibility policy](./docs/upgrade.md) and the [changelog](./CHANGELOG.md). The upgrade fixtures are the original local, Hono + Better Auth and stdio examples. The bilingual quick starts use a free loopback port and close it after verification.

The tag check pins both historical commits, builds them in temporary directories and uploads `upgrade-report` for 0.1.x. To reuse archived packages locally, replace `--from-tags` with `--baseline <0.0.4.tgz> --previous <0.0.9.tgz>` in the same checkout. Tag pushes also record an unpaired `http-benchmark` trend. Use local paired results for the performance decision.

## Preview and deploy the documentation

Use Node.js 22.18+ and pnpm 11.7.0. The library uses npm at the repository root. The VitePress site has its own `docs/site/pnpm-lock.yaml`. Run these commands from the root. If you just completed the upgrade rehearsal, run only the preview command.

```sh
npm ci
pnpm --dir docs/site install --frozen-lockfile --ignore-scripts
npm run docs:build
pnpm --dir docs/site preview
```

The build writes the bilingual site to `artifacts/site/`. Open the loopback URL printed by the preview server, normally `http://127.0.0.1:4173/better-mcp/`. If port 4173 is busy, append `--port 4174` to the preview command. Check both languages, then stop the server with Ctrl+C.

In the repository's **Settings → Pages**, choose **GitHub Actions** as the source. CI checks the API inventory and documentation links and uploads `docs-site` separately from the npm archive. The [Pages workflow](./.github/workflows/pages.yml) deploys the site only after CI succeeds for the current `main` commit. Publishing to npm follows the independent tag workflow. Existing tags keep the checks recorded at their own commits.

## Set up npm Trusted Publishing

The first public version needs an npm maintainer. Publish a verified archive from an authenticated npm CLI with `npm publish ./path/to/redbao-better-mcp-0.0.1.tgz --access public --ignore-scripts` only if that version has never been published.

For subsequent releases, configure the package's [trusted publisher](https://docs.npmjs.com/trusted-publishers/) on npm. Use these exact, case-sensitive settings.

| Setting | Value |
| --- | --- |
| Provider | GitHub Actions |
| Owner | `cute-baobao` |
| Repository | `better-mcp` |
| Workflow filename | `publish.yml` |
| GitHub environment | `npm` |
| Allowed operation | `npm publish` |

A maintainer can also configure the connection from an authenticated npm CLI with two-factor authentication.

```sh
npm trust list @redbao/better-mcp
npm trust github @redbao/better-mcp --repo cute-baobao/better-mcp --file publish.yml --environment npm --allow-publish
```

Check the existing configuration first. npm requires the first successful trusted publication within two days of creating a connection. Create the connection close to the first automated release. If it expires, review and replace the expired entry on npm. The release job requests a short-lived OIDC credential. Keep long-lived npm tokens out of repository secrets. GitHub environment protection rules can require an additional review before deployment.

## Prepare a release

1. Choose the next stable version. Update the package and lockfile together, for example with `npm version patch --no-git-tag-version`. Keep the change under review until CI passes.
2. Run the following checks in a clean checkout. Inspect the archive's file list. The package check installs a temporary consumer, checks its TypeScript declarations and exercises the generated project with MCP Test Lab.

```sh
npm ci
npm test
npm run --silent test:lab
npm run test:package -- --out-dir artifacts/release
version=$(node -p 'require("./package.json").version')
file="./artifacts/release/redbao-better-mcp-$version.tgz"
tar -tzf "$file"
npm publish "$file" --dry-run --access public --ignore-scripts
```

3. Merge the version change to `main` preserving ancestry and verify CI. For an existing tag use the [checkpoint procedure](#development-checkpoints) and skip the commands below. Only for an untagged release, the maintainer creates and pushes the corresponding tag from the intended commit on `main`.

```sh
version=$(node -p 'require("./package.json").version')
git tag -a "v$version" -m "Release @redbao/better-mcp@$version"
git push origin "refs/tags/v$version"
```

4. Check [the publish run](https://github.com/cute-baobao/better-mcp/actions/workflows/publish.yml). The job downloads the exact archive installed during CI, verifies its identity and SHA-512 integrity, and publishes with provenance. It checks the registry's `dist.integrity` after the upload.

If a publish step fails, first check `npm view "@redbao/better-mcp@$version" dist.integrity` and the workflow logs. Retry the run only when the version is absent and the cause has been fixed. A published name/version pair is immutable. Make corrections in a new version.
