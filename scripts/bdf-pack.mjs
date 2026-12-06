/*
 * scripts/bdf-pack.mjs — build a project folder into a JSON pack a game
 * loads (`npm run bdf:pack -- <project.bdf> <out.bdfpack>`): the library's
 * loadProject → buildPack → writePack, refused with the diagnostics when
 * the project has errors. The library is TypeScript, so it is loaded
 * through Vite (already a dependency); nothing else is needed.
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [src, out] = process.argv.slice(2)
if (!src || !out) { console.error('usage: npm run bdf:pack -- <project folder> <output .bdfpack folder>'); process.exit(2) }
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { createServer } = await import('vite')
const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' })
try {
  const lib = await server.ssrLoadModule('/src/bdf4/index.ts')
  const dir = resolve(src), files = {}
  const walk = d => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (!f.startsWith('.')) walk(p) } else if (f.endsWith('.json')) files[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8') } }
  walk(dir)
  const built = lib.buildPack(lib.loadProject(lib.memoryFs(files)))
  if (!built.ok) {
    console.error('the project has errors, so it cannot be built:')
    for (const d of built.diagnostics ?? built.errors ?? []) console.error(`  ${d.code} ${d.file} ${d.path ?? ''} ${d.message}`)
    process.exitCode = 1
  } else {
    const target = resolve(out)
    rmSync(target, { recursive: true, force: true })
    const texts = lib.writePack(built.pack)
    for (const [p, t] of Object.entries(texts)) { mkdirSync(dirname(join(target, p)), { recursive: true }); writeFileSync(join(target, p), t) }
    console.log(`built ${Object.keys(texts).length} files into ${target}`)
  }
} finally { await server.close() }
