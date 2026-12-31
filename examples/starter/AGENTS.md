<!-- better-mcp:start -->
## Working with better-mcp

Keep the MCP definition separate from startup. Export `mcp` or a default server from
`mcp.ts`. Put `listen()` and `stdio()` in their own entry points. Use `--entry <file>`
for another definition module. Importing a module executes its top-level code.

Use the project-local CLI with the optional `mcp-test-lab` dev dependency.
Each invocation prints one JSON document. Local entry checks run top-level code.
Use only trusted modules. Exit 0 means success, 1 a failed check or change, and
2 an input or environment problem.

- Start with `npx --no-install @redbao/better-mcp doctor` and `validate`. Review
  each diagnostic's code, location, severity and fix.
- Use `explain add` or `export` to read the visible contract. For HTTP, keep the
  same test identity throughout.
- Use `generate cases --tool add --out draft.json` with a new path. Review every
  tool and argument, fill in `<REVIEW>` values, and add result assertions before
  running `cases draft.json`. Generation does not call business tools.
- Discover the contract with `npx --no-install @redbao/better-mcp inspect`.
- Call only reviewed tools. Pass JSON with `call <name> --args -` on stdin.
- Run reviewed cases with `npx --no-install @redbao/better-mcp cases`. Add coverage for
  successful results and rejected inputs when changing tools.
- Compare the public tool list with `snapshot > tools.json` before a change and
  `diff tools.json` afterwards. Review changes before replacing a baseline.

For a server using `auth`, use `npx --no-install @redbao/better-mcp --url <endpoint> inspect`
on an authorized test endpoint. Pass tokens through `MCP_LAB_BEARER` or custom
headers through `MCP_LAB_HEADERS` in the environment. Compare snapshots for
the same identity and check denied calls as well as visible tools. Authenticated
servers reject local calls and stdio.
See `node_modules/@redbao/better-mcp/.agents/skills/better-mcp/SKILL.md` for examples.
<!-- better-mcp:end -->
