/*
 * scripts/site-build.mjs — build the documentation website into site-dist/
 * (`npm run site:build`), for GitHub Pages under SITE_BASE (default
 * /arboretum/).
 *
 * - Pages are Markdown in site/pages/ with a small front matter (title,
 *   summary); site/nav.json orders them into sections, which gives the
 *   sidebar, the previous / next links and the page URLs (pages/a/b.md →
 *   <base>a/b/). Two pages are generated: the diagnostics catalog (from the
 *   library, site/gen/diagnostics.ts) and the full spec
 *   (docs/bdf-0.4-spec.md, unchanged).
 * - Links are written as relative .md paths, #anchors, `app/` (the hosted
 *   editor) or `repo:<path>` (a file in the GitHub repository). The build
 *   FAILS on a link to a page or anchor that does not exist, on an image
 *   that does not exist and on an image without alt text.
 * - An image whose PNG has a sidecar JSON (site/shots/lib/annotate.mjs) gets
 *   its legend printed under it as a numbered list.
 * - Every page gets a table of contents (h2/h3); the site gets a search
 *   index (headings and text) for site/assets/search.js.
 * - The editor is built into site-dist/app/ with Vite (ARBORETUM_BASE set
 *   to <base>app/; the normal build is unchanged). SITE_SKIP_APP=1 skips it.
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marked } from 'marked'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SITE = join(root, 'site')
const OUT = join(root, 'site-dist')
const BASE = (process.env.SITE_BASE ?? '/arboretum/').replace(/\/?$/, '/')
const REPO = 'https://github.com/csmallfield/arboretum'
const REPO_BLOB = `${REPO}/blob/bdf-0.4/`
const problems = []
const fail = msg => problems.push(msg)

// ── pages ──────────────────────────────────────────────────────────────
const nav = JSON.parse(readFileSync(process.env.SITE_NAV ?? join(SITE, 'nav.json'), 'utf8'))
const order = nav.flatMap(s => s.pages.map(id => ({ id, section: s.section })))
const urlOf = id => (id === 'index' ? BASE : `${BASE}${id}/`)
const GENERATED = { 'reference/spec': specSource, 'reference/diagnostics': diagnosticsSource }

function frontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text)
  if (!m) return { meta: {}, body: text }
  const meta = {}
  for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
  return { meta, body: text.slice(m[0].length) }
}

function specSource() {
  const body = readFileSync(join(root, 'docs', 'bdf-0.4-spec.md'), 'utf8')
  const intro = `> [!NOTE]\n> This is the format specification exactly as it is in the repository ([docs/bdf-0.4-spec.md](repo:docs/bdf-0.4-spec.md)). It is written for implementers. To learn the format by doing, start with the [QuickStart](../quickstart.md).\n\n`
  return { meta: { title: 'BDF 0.4 specification', summary: 'The full format specification, unchanged from the repository.' }, body: intro + body.replace(/^# .*\n/, ''), spec: true }
}

let diagRows = null
function diagnosticsSource() {
  const src = readFileSync(join(SITE, 'pages', 'reference', 'diagnostics.md'), 'utf8')
  const { meta, body } = frontMatter(src)
  const sev = ['error', 'warning', 'info']
  let table = ''
  const groups = new Map()
  for (const r of diagRows) { const g = r.code.split('.')[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r) }
  for (const [g, rows] of groups) {
    table += `\n### ${g}\n\n<div class="table-wrap"><table class="diag"><thead><tr><th>Code</th><th>Severity</th><th>Meaning</th><th>Quick fix</th></tr></thead><tbody>\n`
    for (const r of rows.sort((a, b) => sev.indexOf(a.severity) - sev.indexOf(b.severity) || a.code.localeCompare(b.code))) {
      table += `<tr id="${r.code.replace(/\./g, '-')}"><td><code>${r.code}</code></td><td><span class="sev sev-${r.severity}">${r.severity}</span></td><td>${esc(r.description)}</td><td>${r.fixes.length ? r.fixes.map(f => `<strong>${esc(f)}</strong>`).join('<br>') : '—'}</td></tr>\n`
    }
    table += '</tbody></table></div>\n'
  }
  const counts = sev.map(s => `${diagRows.filter(r => r.severity === s).length} ${s === 'info' ? 'info' : s + 's'}`).join(', ')
  return { meta, body: body.replace('<!-- catalog -->', table).replace('<!-- counts -->', `${diagRows.length} codes: ${counts}`) }
}

// ── markdown ───────────────────────────────────────────────────────────
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const strip = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
function slugger() {
  const seen = new Map()
  return text => {
    let s = strip(text).toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    const n = seen.get(s) ?? 0
    seen.set(s, n + 1)
    return n ? `${s}-${n}` : s
  }
}
const inline = new Marked({ gfm: true })
const legendHtml = legend => {
  if (!legend?.length) return ''
  const items = legend.map(l => l.n === null
    ? `<li class="key"><span class="keys">${l.keys.map(k => `<kbd>${esc(k)}</kbd>`).join(' + ')}</span> ${inline.parseInline(l.label)}</li>`
    : `<li value="${l.n}">${inline.parseInline(l.label)}</li>`).join('')
  return `<ol class="legend">${items}</ol>`
}

function renderPage(page) {
  const slug = slugger()
  const headings = []
  const links = []
  const images = []
  const md = new Marked({ gfm: true })
  md.use({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens)
        const id = slug(html)
        if (depth === 2 || depth === 3) headings.push({ id, depth, text: strip(html) })
        if (depth === 1) return `<h1>${html}</h1>\n`
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${html}</h${depth}>\n`
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens)
        const out = resolveLink(page, href)
        links.push({ href, out })
        const ext = /^https?:/.test(out)
        return `<a href="${esc(out)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' rel="noopener"' : ''}>${text}</a>`
      },
      image({ href, text }) {
        images.push({ href, text })
        if (!text?.trim()) fail(`${page.id}: image without alt text: ${href}`)
        if (!href.startsWith('img/')) fail(`${page.id}: image paths start with img/ (the site's image folder): ${href}`)
        const file = join(SITE, href)
        const rel = relative(SITE, file).split('\\').join('/')
        if (!existsSync(file)) { fail(`${page.id}: missing image ${href}`); return '' }
        const side = file.replace(/\.png$/, '.json')
        const meta = existsSync(side) ? JSON.parse(readFileSync(side, 'utf8')) : null
        const src = BASE + rel
        const dims = meta ? ` width="${meta.width}" height="${meta.height}"` : ''
        return `<figure class="shot"><a class="zoom" href="${src}" aria-label="Open the image full size: ${esc(text)}"><img src="${src}" alt="${esc(text)}"${dims} loading="lazy" decoding="async"></a>${legendHtml(meta?.legend)}</figure>`
      },
      blockquote({ tokens }) {
        const first = tokens[0]
        const m = first?.type === 'paragraph' && /^\[!(TIP|NOTE|WARNING|MAKE|LEARN|NEED|TIME)\]\s*/.exec(first.raw)
        if (!m) return `<blockquote>${this.parser.parse(tokens)}</blockquote>\n`
        const kind = m[1].toLowerCase()
        const label = { tip: 'Tip', note: 'Note', warning: 'Warning', make: 'What you will make', learn: 'What you will learn', need: 'You need', time: 'Time' }[kind]
        const rest = new Marked({ gfm: true })
        const t = first.text.replace(/^\[![A-Z]+\]\s*/, '')
        const inner = this.parser.parse([{ ...first, raw: t, text: t, tokens: rest.Lexer.lexInline(t) }, ...tokens.slice(1)])
        if (['make', 'learn', 'need', 'time'].includes(kind)) return `<div class="fact fact-${kind}"><p class="k">${label}</p>${inner}</div>\n`
        return `<aside class="callout ${kind}"><p class="callout-title">${label}</p>${inner}</aside>\n`
      },
      // raw HTML (the home page's cards, the pattern thumbnails): its links and images are resolved and checked like Markdown's
      html({ text }) {
        return text
          .replace(/href="([^"]+)"/g, (_, h) => `href="${esc(resolveLink(page, h))}"`)
          .replace(/<img([^>]*?)src="([^"]+)"([^>]*)>/g, (all, a, src, b) => {
            if (!src.startsWith('img/')) fail(`${page.id}: image paths start with img/: ${src}`)
            else if (!existsSync(join(SITE, src))) fail(`${page.id}: missing image ${src}`)
            if (!/alt="[^"]+"/.test(a + b)) fail(`${page.id}: image without alt text: ${src}`)
            images.push({ href: src, text: 'html' })
            return `<img${a}src="${BASE}${src}"${b}>`
          })
      },
      code({ text, lang }) {
        return `<pre class="code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(text)}</code></pre>\n`
      },
      table(token) {
        const head = token.header.map(c => `<th${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</th>`).join('')
        const body = token.rows.map(r => `<tr>${r.map(c => `<td${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`).join('\n')
        return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>\n`
      },
    },
  })
  const html = md.parse(page.body)
  return { html, headings, links, images }
}

function resolveLink(page, href) {
  if (/^(https?:|mailto:)/.test(href)) return href
  if (href.startsWith('repo:')) {
    const p = href.slice(5)
    if (!existsSync(join(root, p.split('#')[0]))) fail(`${page.id}: repo link to a file that does not exist: ${p}`)
    return REPO_BLOB + p
  }
  if (href === 'app/' || href.startsWith('app/?') || href.startsWith('app/#')) return BASE + href
  if (href.startsWith('#')) { page.pendingAnchors.push({ id: page.id, anchor: href.slice(1) }); return href }
  const [path, anchor] = href.split('#')
  if (!path.endsWith('.md')) { fail(`${page.id}: link is not a page (.md), an anchor, app/ or repo: — ${href}`); return href }
  const target = posix.normalize(posix.join(posix.dirname(page.id), path)).replace(/\.md$/, '')
  const id = target === 'index' ? 'index' : target
  if (!order.some(o => o.id === id)) { fail(`${page.id}: link to a page that does not exist: ${href}`); return href }
  if (anchor) page.pendingAnchors.push({ id, anchor })
  return urlOf(id) + (anchor ? `#${anchor}` : '')
}

// ── layout ─────────────────────────────────────────────────────────────
function navHtml(current) {
  return nav.map(s => `<div class="nav-section"><p class="nav-title">${esc(s.section)}</p><ul>${s.pages.map(id => {
    const p = pages.get(id)
    return `<li><a href="${urlOf(id)}"${id === current ? ' aria-current="page"' : ''}>${esc(p.meta.nav ?? p.meta.title)}</a></li>`
  }).join('')}</ul></div>`).join('')
}

function layout(page, content) {
  const i = order.findIndex(o => o.id === page.id)
  const prev = i > 0 ? order[i - 1] : null, next = i >= 0 ? order[i + 1] : null
  const toc = page.headings.filter(h => h.depth === 2 || (h.depth === 3 && !page.spec))
  const tocHtml = toc.length > 1 ? `<nav class="toc" aria-label="On this page"><details open><summary>On this page</summary><ul>${toc.map(h => `<li class="d${h.depth}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ul></details></nav>` : ''
  const pn = `<nav class="prevnext" aria-label="Previous and next">${prev ? `<a class="prev" href="${urlOf(prev.id)}"><span>Previous</span>${esc(pages.get(prev.id).meta.title)}</a>` : '<span></span>'}${next ? `<a class="next" href="${urlOf(next.id)}"><span>Next</span>${esc(pages.get(next.id).meta.title)}</a>` : ''}</nav>`
  const title = page.id === 'index' ? 'Arboretum — a node-graph editor for branching dialogue' : `${page.meta.title} — Arboretum`
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.meta.summary ?? '')}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 18 18%27%3E%3Cpath d=%27M9 16C9 10 5 7 3 4c5-1 11 1 12 7 0 2-1 4-3 5-1-1-2-3-3-5%27 stroke=%27%234f8e62%27 stroke-width=%271.6%27 fill=%27none%27/%3E%3C/svg%3E">
<script>(function(){try{var t=localStorage.getItem('arboretum_docs_theme');if(!t)t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.documentElement.setAttribute('data-theme',t)}catch(e){}})()</script>
<link rel="stylesheet" href="${BASE}assets/site.css">
</head>
<body data-base="${BASE}">
<a class="skip" href="#main">Skip to the content</a>
<header class="top">
  <button class="menu-btn" aria-label="Open the navigation" aria-expanded="false" aria-controls="sidebar"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
  <a class="brand" href="${BASE}"><svg viewBox="0 0 18 18" width="20" height="20" aria-hidden="true"><path d="M9 16C9 10 5 7 3 4c5-1 11 1 12 7 0 2-1 4-3 5-1-1-2-3-3-5" stroke="#4f8e62" stroke-width="1.6" fill="none"/></svg><span>Arboretum</span><span class="brand-sub">docs</span></a>
  <div class="search" role="search"><input type="search" id="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" spellcheck="false"><ul class="results" id="results" role="listbox" hidden></ul></div>
  <button class="theme-btn" aria-label="Switch between dark and light" title="Dark / light"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="4.2" fill="currentColor"/><path d="M10 1.5v2.2M10 16.3v2.2M1.5 10h2.2M16.3 10h2.2M4 4l1.5 1.5M14.5 14.5L16 16M4 16l1.5-1.5M14.5 5.5L16 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
  <a class="open-app" href="${BASE}app/">Open the editor</a>
</header>
<div class="shell">
<aside class="sidebar" id="sidebar" aria-label="Documentation">${navHtml(page.id)}</aside>
<div class="scrim" hidden></div>
<main id="main" class="${page.spec ? 'spec' : ''}${page.id === 'index' ? ' home' : ''}">
<article>
${page.id === 'index' || i < 0 ? '' : `<p class="crumb">${esc(order[i].section)}</p>`}
${content.replace(/<h1>/, `<h1>`).replace(/(<\/h1>\n)/, `$1${tocHtml}`)}
</article>
${page.id === 'index' || i < 0 ? '' : pn}
<footer class="foot"><p>Arboretum and BDF 0.4. <a href="${REPO}" rel="noopener">Source on GitHub</a>. No cookies, no trackers.</p></footer>
</main>
</div>
<div class="lightbox" hidden><button class="lb-close" aria-label="Close the image">×</button><img alt=""></div>
<script src="${BASE}assets/site.js" defer></script>
</body>
</html>
`
}

// ── build ──────────────────────────────────────────────────────────────
const pages = new Map()
async function loadDiagnostics() {
  const { createServer } = await import('vite')
  const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' })
  try {
    const mod = await server.ssrLoadModule('/site/gen/diagnostics.ts')
    const neg = join(root, 'examples', 'negative')
    const fixtures = {}
    for (const c of JSON.parse(readFileSync(join(neg, 'CASES.json'), 'utf8'))) {
      const dir = join(neg, c.folder), texts = {}
      const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else texts[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8') } }
      walk(dir)
      fixtures[c.folder] = texts
    }
    diagRows = mod.diagnosticRows(fixtures)
  } finally { await server.close() }
}

await loadDiagnostics()
for (const { id } of order) {
  if (pages.has(id)) { fail(`nav.json lists ${id} twice`); continue }
  const file = join(SITE, 'pages', id + '.md')
  let src
  if (GENERATED[id]) src = GENERATED[id]()
  else if (existsSync(file)) src = frontMatter(readFileSync(file, 'utf8'))
  else { fail(`nav.json lists ${id}, but site/pages/${id}.md does not exist`); continue }
  if (!src.meta.title) fail(`${id}: no title in its front matter`)
  pages.set(id, { id, dir: dirname(file), ...src, pendingAnchors: [] })
}
// every page file is in the navigation (no orphans)
const walkMd = (d, pre = '') => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walkMd(join(d, f), pre + f + '/') : f.endsWith('.md') ? [pre + f.slice(0, -3)] : [])
for (const id of walkMd(join(SITE, 'pages'))) if (!pages.has(id)) fail(`site/pages/${id}.md is not in nav.json`)

const rendered = new Map()
for (const p of pages.values()) {
  const r = renderPage(p)
  p.headings = r.headings
  p.title = p.meta.title
  p.ids = new Set([...r.html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]))
  rendered.set(p.id, r)
}
for (const p of pages.values()) for (const a of p.pendingAnchors) {
  const t = pages.get(a.id)
  if (t && !t.ids.has(a.anchor)) fail(`${p.id}: link to #${a.anchor} on ${a.id}, which has no such heading`)
}
if (problems.length && process.env.SITE_LOOSE) console.warn('LOOSE (draft) build, these would fail:\n  ' + problems.join('\n  '))
else if (problems.length) {
  console.error('site build failed:\n  ' + problems.join('\n  '))
  process.exit(1)
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const search = []
for (const p of pages.values()) {
  const r = rendered.get(p.id)
  const html = layout(p, r.html)
  const dir = p.id === 'index' ? OUT : join(OUT, p.id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.html'), html)
  // search: the page, then each section (heading + its text)
  const sections = r.html.split(/(?=<h[23] id=")/)
  const body = s => strip(s.replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<ol class="legend">[\s\S]*?<\/ol>/g, ' ')).replace(/#(?=\S)/g, '').replace(/\s+/g, ' ').trim()
  search.push({ u: urlOf(p.id), t: p.meta.title, s: order.find(o => o.id === p.id).section, x: body(sections[0]).slice(0, p.spec ? 300 : 600) })
  for (const sec of sections.slice(1)) {
    const m = /<h[23] id="([^"]+)">(?:<a[^>]*>#<\/a>)?([\s\S]*?)<\/h[23]>/.exec(sec)
    if (!m) continue
    search.push({ u: urlOf(p.id) + '#' + m[1], t: strip(m[2]), p: p.meta.title, x: body(sec.slice(m[0].length)).slice(0, p.spec ? 200 : 400) })
  }
}
writeFileSync(join(OUT, 'search.json'), JSON.stringify(search))
writeFileSync(join(OUT, '404.html'), layout({ id: '404', meta: { title: 'Not found' }, headings: [] }, `<h1>Not found</h1>\n<p>There is no page here. Try the <a href="${BASE}">home page</a> or the search.</p>`).replace(/<p class="crumb">.*?<\/p>/, ''))
writeFileSync(join(OUT, '.nojekyll'), '')
cpSync(join(SITE, 'assets'), join(OUT, 'assets'), { recursive: true })
cpSync(join(SITE, 'img'), join(OUT, 'img'), { recursive: true, filter: f => !f.endsWith('.json') })
// fonts: the same self-hosted families the editor uses (SIL OFL 1.1)
const fonts = join(OUT, 'assets', 'fonts')
mkdirSync(fonts, { recursive: true })
for (const [pkg, file] of [['inter', 'inter-latin-wght-normal.woff2'], ['inter', 'inter-latin-ext-wght-normal.woff2'], ['fraunces', 'fraunces-latin-wght-normal.woff2']]) {
  cpSync(join(root, 'node_modules', '@fontsource-variable', pkg, 'files', file), join(fonts, file))
  cpSync(join(root, 'node_modules', '@fontsource-variable', pkg, 'LICENSE'), join(fonts, `${pkg}-LICENSE.txt`))
}
// unused images are a warning, not a failure
const used = new Set([...rendered.values()].flatMap(r => r.images.map(i => i.href)))
const allImgs = []
const walkImg = (d, pre) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walkImg(p, pre + f + '/'); else if (f.endsWith('.png')) allImgs.push(pre + f) } }
walkImg(join(SITE, 'img'), 'img/')
const unused = allImgs.filter(i => !used.has(i))
if (unused.length) console.warn(`warning: ${unused.length} image(s) not used by any page: ${unused.join(', ')}`)

if (!process.env.SITE_SKIP_APP) {
  execFileSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', join(OUT, 'app'), '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit', env: { ...process.env, ARBORETUM_BASE: BASE + 'app/' } })
}
const size = d => readdirSync(d).reduce((n, f) => { const p = join(d, f); return n + (statSync(p).isDirectory() ? size(p) : statSync(p).size) }, 0)
console.log(`site built: ${pages.size} pages, ${allImgs.length} images, ${search.length} search entries, ${(size(OUT) / 1048576).toFixed(1)} MB in site-dist/ (base ${BASE})`)
