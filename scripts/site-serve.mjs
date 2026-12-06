/*
 * scripts/site-serve.mjs — serve site-dist/ locally under the same base
 * path GitHub Pages uses (`npm run site:serve`, http://localhost:4173/arboretum/),
 * to check the built site and the hosted editor before publishing.
 * Directory URLs serve their index.html; anything else is a 404 page.
 */

import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('..', import.meta.url)), 'site-dist')
const BASE = (process.env.SITE_BASE ?? '/arboretum/').replace(/\/?$/, '/')
const PORT = Number(process.env.PORT ?? 4173)
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' }

createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0])
  if (url === '/') { res.writeHead(302, { location: BASE }); res.end(); return }
  if (!url.startsWith(BASE)) { res.writeHead(404); res.end('not under ' + BASE); return }
  let file = normalize(join(root, url.slice(BASE.length)))
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return }
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!url.endsWith('/')) { res.writeHead(301, { location: url + '/' }); res.end(); return }
    file = join(file, 'index.html')
  }
  if (!existsSync(file)) { res.writeHead(404, { 'content-type': TYPES['.html'] }); res.end(readFileSync(join(root, '404.html'))); return }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  res.end(readFileSync(file))
}).listen(PORT, () => console.log(`site-dist/ at http://localhost:${PORT}${BASE}`))
