import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { marked, Renderer, type Tokens } from 'marked'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'artifacts/site')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const { version, homepage } = JSON.parse(read('package.json'))
const repo = homepage.split('#')[0]
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
type Page = { source: string; file: string; title: string; zh: boolean; pair?: string }
const pages: Page[] = []
for (const [id, source, en, zh] of [
  ['index', 'README', 'Quick start', '快速开始'],
  ['guide', 'docs/guide', 'Tools and transports', '工具与传输'],
  ['auth', 'examples/auth/README', 'Authentication', '身份认证'],
  ['plugins', 'docs/plugins', 'Write a plugin', '插件开发'],
  ['edge', 'docs/edge', 'Edge runtimes', 'Edge 运行时'],
  ['bench', 'docs/bench', 'Benchmarks', '性能基准'],
  ['upgrade', 'docs/upgrade', 'Upgrade to 0.1', '升级到 0.1'],
] as const) {
  const file = id + '.html'
  const other = id + '.zh-CN.html'
  pages.push({ source: source + '.md', file, title: en, zh: false, pair: other },
    { source: source + '.zh-CN.md', file: other, title: zh, zh: true, pair: file })
}
pages.push(
  { source: 'CHANGELOG.md', file: 'changelog.html', title: 'Changelog', zh: false },
  { source: 'RELEASING.md', file: 'releasing.html', title: 'Publishing', zh: false },
  { source: 'docs/roadmap.zh-CN.md', file: 'roadmap.html', title: '版本路线图', zh: true },
)
const bySource = new Map(pages.map(page => [page.source, page.file]))
const assets = new Map([['docs/api-0.1.json', 'api-0.1.json'], ['docs/site/style.css', 'style.css'],
  ['docs/site/site.js', 'site.js'], ['docs/site/icon.svg', 'icon.svg']])
const sourceFiles = new Set<string>()
function link(page: Page, href: string) {
  if (/^https:\/\//.test(href)) return href
  if (href.startsWith('#')) return href
  const [path, hash] = href.split('#')
  assert.ok(path && !path.includes(':') && !path.startsWith('/'), href)
  const rel = posix.normalize(posix.join(dirname(page.source), decodeURIComponent(path)))
  assert.ok(!rel.startsWith('../'), href)
  const target = bySource.get(rel) ?? assets.get(rel)
  if (target) return target + (hash ? '#' + hash : '')
  const kind = statSync(join(root, rel)).isDirectory() ? 'tree' : 'blob'
  sourceFiles.add(rel)
  return `${repo}/${kind}/v${version}/${rel}${hash ? '#' + hash : ''}`
}

function highlight(text: string) {
  const scan = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text)
  const K = ts.SyntaxKind
  let html = ''
  for (let k = scan.scan(); k !== K.EndOfFileToken; k = scan.scan()) {
    const token = escape(scan.getTokenText())
    const style = k >= K.FirstKeyword && k <= K.LastKeyword ? 'keyword'
      : k === K.StringLiteral || k === K.NoSubstitutionTemplateLiteral ? 'string'
      : k === K.SingleLineCommentTrivia || k === K.MultiLineCommentTrivia ? 'comment'
      : k === K.NumericLiteral ? 'number' : ''
    html += style ? `<span class="${style}">${token}</span>` : token
  }
  return html
}

function render(page: Page) {
  const { zh, file, title, source, pair } = page
  const tr = (en: string, cn: string) => zh ? cn : en
  const toc: string[] = []
  const anchors = new Set<string>()
  const renderer = new Renderer()
  renderer.link = function (token) {
    return Renderer.prototype.link.call(this, { ...token, href: link(page, token.href) })
  }
  renderer.html = ({ text }) => /^(?:<a id="v\d+">|<\/a>)$/.test(text) ? text : escape(text)
  renderer.heading = function ({ depth, tokens }) {
    const heading = this.parser.parseInline(tokens)
    const label = heading.replace(/<[^>]+>/g, '')
    const base = label.toLowerCase().replace(/[^\p{Letter}\p{Number}\s_-]/gu, '').replace(/\s+/g, '-')
    let id = base
    for (let i = 1; anchors.has(id); i++) id = base + '-' + i
    anchors.add(id)
    if (depth === 2 || depth === 3) toc.push(`<a class="h${depth}" href="#${id}">${label}</a>`)
    return `<h${depth} id="${id}">${heading}</h${depth}>\n`
  }
  renderer.code = ({ text, lang }: Tokens.Code) => {
    const label = lang === 'ts' ? 'TypeScript' : lang === 'sh' ? 'Terminal' : escape(lang ?? 'Text')
    return `<figure><figcaption><span>${label}</span><button type="button" hidden>${tr('Copy','复制')}</button></figcaption>
      <pre tabindex="0"><code>${lang === 'ts' ? highlight(text) : escape(text)}</code></pre></figure>`
  }
  renderer.table = function (token) {
    return `<div class="scroll" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>`
  }
  const content = marked.parse(read(source), { renderer, async: false })
  const home = zh ? 'index.zh-CN.html' : 'index.html'
  const list = pages.filter(p => p.pair && p.zh === zh)
  const index = list.indexOf(page)
  const next = list[index + 1]
  const menu = (p: Page) => `<a href="${p.file}"${p === page ? ' aria-current="page"' : ''}>${p.title}</a>`
  const links = `<div class="caption">${tr('Documentation','开发文档')}</div>${list.map(menu).join('')}
    <div class="caption">${tr('Project','项目')}</div>${pages.filter(p => !p.pair).map(menu).join('')}`
  const other = pair ?? (zh ? 'index.html' : 'index.zh-CN.html')
  return `<!doctype html>
<html lang="${tr('en','zh-CN')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · better-mcp</title>
<link rel="icon" href="icon.svg"><link rel="stylesheet" href="style.css"><script src="site.js" defer></script>
</head><body>
<a class="skip" href="#content">${tr('Skip to content','跳至正文')}</a>
<header><div class="bar">
<a class="brand" href="${home}"><img src="icon.svg" alt="" width="34" height="34">better-mcp</a>
<span class="version">v${version}</span><a class="lang" href="${other}" lang="${tr('zh-CN','en')}">${tr('简体中文','English')}</a>
<a class="source" href="${repo}/tree/v${version}">GitHub ↗</a></div></header>
<div class="layout">
<nav class="side" aria-label="${tr('Documentation','开发文档')}">${links}</nav>
<details class="mobile"><summary>${tr('Menu','目录')} <span>${title}</span></summary><nav>${links}</nav></details>
<main id="content">
<div class="eyebrow"><i></i> ${pair ? tr('Documentation','开发文档') : tr('Project','项目')} / ${title}</div>
<article>${content}</article>
<footer><a href="${repo}/blob/v${version}/${source}">${tr('View source','查看源码')} ↗</a>
${next && index >= 0 ? `<a href="${next.file}">${next.title} →</a>` : `<a href="${home}">${tr('Quick start','快速开始')} →</a>`}</footer>
</main>
<aside><div class="caption">${tr('On this page','本页内容')}</div>${toc.join('')}</aside>
</div></body></html>\n`
}

const built = new Map(pages.map(page => [page.file, render(page)]))
const ids = new Map<string, Set<string>>()
for (const [file, html] of built) {
  const names = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]!)
  assert.equal(names.length, new Set(names).size, file + ' has duplicate IDs')
  ids.set(file, new Set(names))
}
let count = 0
for (const [file, html] of built) {
  for (const match of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const href = match[1]!
    if (href.startsWith('https://')) continue
    const [path, hash] = href.split('#')
    const target = path || file
    assert.ok(built.has(target) || [...assets.values()].includes(target), file + ' → ' + href)
    if (hash) assert.ok(ids.get(target)?.has(decodeURIComponent(hash)), file + ' → ' + href)
    count++
  }
}
mkdirSync(out, { recursive: true })
for (const [file, html] of built) writeFileSync(join(out, file), html)
for (const [from, to] of assets) copyFileSync(join(root, from), join(out, to))
console.log(`Built ${built.size} pages in artifacts/site. Checked ${count} internal links and ${sourceFiles.size} repository targets.`)
