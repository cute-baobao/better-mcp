# 发布 @redbao/better-mcp

[English](../RELEASING.md)

[npm 发布工作流](../.github/workflows/publish.yml)会校验稳定版本标签。若提交已在 `main` 上，推送普通的正式版标签可以自动发布。提交拉取请求或向 `main` 推送都会运行 [CI](../.github/workflows/ci.yml)。命令行程序名仍为 `better-mcp`。

## 开发检查点

在 `dev` 分支开发。附注标签的标题以 `Dev checkpoint ` 开头时，推送该标签只会触发验证，重新运行这次工作流也只会验证。若标签对应的提交尚未合入 `main`，推送标签也只会验证。单独推送分支不会发布 npm 包。

发布开发检查点时，先保留原提交的历史关系合入 `main`，等待 CI 通过，再确认 npm 上尚未发布该版本。[0.1.0 已在 npm 发布](https://www.npmjs.com/package/@redbao/better-mcp/v/0.1.0)。发布后续版本时，切到对应的发布提交，确认版本尚未发布并检查压缩包后，由维护者执行以下命令。

```sh
tag="v$(node -p 'require("./package.json").version')"
gh workflow run publish.yml --ref "$tag" -f "confirm=$tag"
```

选定的标签必须与确认值和包版本一致，且指向已合入 `main` 的提交。请保留已有检查点，不要删除、移动或重建标签。可以跳过更早的检查点。

## 演练升级到 0.1.x

准备干净的工作区、Node.js 22.18+、pnpm 11.7.0 和可信的本地标签 `v0.0.4`、`v0.0.9`。构建历史版本时会执行 npm 生命周期脚本。在仓库根目录执行以下命令，保留生成的报告和压缩包供复核。升级测试会逐一比对本地安装包的 SHA-512 与锁文件中的完整性校验值。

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

测试需要本地 [workerd 可执行文件](./edge.zh-CN.md#复测步骤)和[支持 cgroup v2 的 Docker](./bench.zh-CN.md#单独验证内存容量)。发布后续补丁版时，还要和紧邻的上一个可信标签做对比。复核[兼容策略](./upgrade.zh-CN.md)和[变更日志](./changelog.zh-CN.md)。升级测试沿用原有的本地调用、Hono + Better Auth 和 stdio 示例。中英文快速开始示例会使用空闲的回环端口，并在验证结束后关闭。

标签检查会锁定两个历史提交，分别在临时目录构建，并为 0.1.x 上传 `upgrade-report`。若本地已有历史版本的压缩包，可在同一工作区将 `--from-tags` 替换为 `--baseline <0.0.4.tgz> --previous <0.0.9.tgz>`。推送标签还会生成单版本趋势报告 `http-benchmark`。发布前的性能判断以本地配对测试为准。

## 预览和部署文档

使用 Node.js 22.18+ 和 pnpm 11.7.0。仓库根目录用 npm 管理库依赖，VitePress 站点使用独立的锁文件 `docs/site/pnpm-lock.yaml`。在仓库根目录执行以下命令。若刚完成上述升级演练，只需运行最后一条预览命令。

```sh
npm ci
pnpm --dir docs/site install --frozen-lockfile --ignore-scripts
npm run docs:build
pnpm --dir docs/site preview
```

构建产物位于 `artifacts/site/`。打开预览服务输出的本机回环地址，默认为 `http://127.0.0.1:4173/better-mcp/`。如 4173 已占用，在预览命令末尾加上 `--port 4174`。检查中英文页面后，按 Ctrl+C 关闭预览服务。

在仓库的 **Settings → Pages** 中选择 **GitHub Actions** 作为发布来源。CI 会检查 API 清单和文档链接，将站点作为 `docs-site` 单独上传。[Pages 工作流](../.github/workflows/pages.yml)仅在 `main` 当前提交通过 CI 后部署站点。npm 包由独立的标签工作流发布。已有标签继续执行其对应提交中的检查。

## 配置 npm 可信发布

首次公开发布需要 npm 维护者权限。仅在该版本从未发布过时，才可用已登录的 npm CLI 执行 `npm publish ./path/to/redbao-better-mcp-0.0.1.tgz --access public --ignore-scripts` 发布已验证的压缩包。

后续版本在 npm 上为该包配置[可信发布者](https://docs.npmjs.com/trusted-publishers/)。以下配置区分大小写。

| 配置项 | 值 |
| --- | --- |
| 提供方 | GitHub Actions |
| 所有者 | `cute-baobao` |
| 仓库 | `better-mcp` |
| 工作流文件名 | `publish.yml` |
| GitHub 环境 | `npm` |
| 允许的操作 | `npm publish` |

维护者也可以通过已登录且启用双因素认证的 npm CLI 配置连接。

```sh
npm trust list @redbao/better-mcp
npm trust github @redbao/better-mcp --repo cute-baobao/better-mcp --file publish.yml --environment npm --allow-publish
```

先检查已有配置。npm 要求在创建连接后的两天内首次成功完成可信发布，因此建议在首次自动发布前再创建连接。若已过期，请在 npm 上复核并替换过期的配置。发布任务会请求短期 OIDC 凭据，请勿在仓库密钥中保存长期 npm 令牌。GitHub 环境保护规则可能要求在部署前进行额外审核。

## 准备发布

1. 选择下一个稳定版本，同时更新包清单与锁文件。例如，执行 `npm version patch --no-git-tag-version` 递增补丁版本。等待 CI 通过后再合入。
2. 在干净的工作区运行以下检查并复核压缩包的文件清单。打包测试会将包安装到临时项目，检查 TypeScript 声明，并用 MCP Test Lab 验证生成的示例项目。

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

3. 合入 `main` 时保留原提交的历史关系，并确认 CI 通过。若标签已存在，请按[开发检查点](#开发检查点)流程操作，跳过下方的建标签命令。只有尚未打标签时，维护者才在 `main` 的目标提交上创建并推送对应标签。

```sh
version=$(node -p 'require("./package.json").version')
git tag -a "v$version" -m "Release @redbao/better-mcp@$version"
git push origin "refs/tags/v$version"
```

4. 查看[发布工作流的运行结果](https://github.com/cute-baobao/better-mcp/actions/workflows/publish.yml)。任务会下载 CI 安装验证过的同一份压缩包，核对包身份和 SHA-512，发布时附带来源证明。上传后还会核验 npm 注册表中的 `dist.integrity`。

若发布步骤失败，先执行 `npm view "@redbao/better-mcp@$version" dist.integrity` 并查看工作流日志。仅在确认该版本不存在且已修复失败原因后重试。已发布的包名与版本组合不可覆盖，需要修正时请发布新版本。
