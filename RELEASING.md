# Publishing @redbao/better-mcp

The [publish workflow](./.github/workflows/publish.yml) verifies stable version tags. A regular release tag pushed on a commit already in `main` can publish automatically. Pull requests and pushes to `main` run [CI](./.github/workflows/ci.yml). The CLI executable remains `better-mcp`.

## Development checkpoints

Keep development on `dev`. Annotated tags with a subject beginning with `Dev checkpoint ` run verification only on push, including reruns. A tag outside `main` also runs verification only. Branch pushes alone never publish a package.

To release a checkpoint, merge its commit into `main` preserving ancestry, wait for CI and verify the exact version is still unpublished. Then the maintainer can explicitly select that tag for publication. For example, to publish **only v0.1.0** after reviewing its archive:

```sh
gh workflow run publish.yml --ref v0.1.0 -f confirm=v0.1.0
```

The selected tag must match the confirmation, package version and a commit on `main`. Do not delete, move or recreate an existing checkpoint. Publishing earlier checkpoints is optional.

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

3. Merge the version change to `main`. From the intended release commit on `main`, the maintainer creates and pushes only the corresponding tag.

```sh
version=$(node -p 'require("./package.json").version')
git tag -a "v$version" -m "Release @redbao/better-mcp@$version"
git push origin "refs/tags/v$version"
```

4. Check [the publish run](https://github.com/cute-baobao/better-mcp/actions/workflows/publish.yml). The job downloads the exact archive installed during CI, verifies its identity and SHA-512 integrity, and publishes with provenance. It checks the registry's `dist.integrity` after the upload.

If a publish step fails, first check `npm view "@redbao/better-mcp@$version" dist.integrity` and the workflow logs. Retry the run only when the version is absent and the cause has been fixed. A published name/version pair is immutable. Make corrections in a new version.
