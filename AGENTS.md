# Working on better-mcp

## Branch and deployment workflow

- Check the current branch before editing. Make all code, test, documentation
  and workflow changes on `dev`. Commit them there. Preserve any uncommitted
  work when switching branches.
- Reserve `main` for stable deployments. Before merging `dev` into `main`,
  run `npm test`, `npm run --silent test:lab` and the applicable checks below
  on the candidate commit. Resolve failures on `dev` and rerun the checks.
  If a pull request is open, wait for its CI checks to pass.
- Once the candidate is stable, the user merges it into `main` and pushes
  `main` for deployment. Only the user may push branches or tags.
- A push to `main` runs CI. Publishing to npm requires a separate version
  tag as described in [RELEASING.md](./RELEASING.md).

## Development and validation

This checkout is the library. Use Node.js 22.18+ and `npm ci` to prepare it.
Run `npm test` for strict types, editor inference, framework adapters and protocol tests.
Build with `npm run build` before checking a changed CLI or library directly.

```sh
npm run --silent mcp -- inspect
npm run --silent mcp -- call add --args '{"a":24,"b":18}'
npm run --silent mcp -- cases
```

These commands run the local tabletop example through MCP Test Lab over stdio.
For other entries use `node dist/cli/index.js --entry <file> inspect`.
See [the project skill](./.agents/skills/better-mcp/SKILL.md) for contract checks.

For auth changes run `npm run test:auth`. It starts isolated loopback servers and
uses temporary Better Auth sessions and OAuth clients. Authenticated definitions
are HTTP-only. Use `node dist/cli/index.js --url <endpoint> inspect` on an
authorized test endpoint. Keep credentials out of source, command lines and snapshots.

Keep the package ESM-only. Framework and test dependencies belong behind optional
entry points. Validate the packed package in an isolated project after export changes.
The npm package is `@redbao/better-mcp`. Keep its CLI name `better-mcp`.
The unscoped registry package is unrelated.
Use `npm run test:package -- --out-dir artifacts/release` to keep a tested archive.
See [release instructions](./RELEASING.md) before making a release.
