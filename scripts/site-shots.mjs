/*
 * scripts/site-shots.mjs — run the documentation's tutorial scripts
 * (`npm run site:shots [name…]`).
 *
 * Each site/shots/<page>.mjs performs its tutorial in the real editor with
 * Playwright and takes the page's annotated screenshots into
 * site/img/<page>/. A script is its tutorial's test: it fails if a step
 * fails, if it does not end by asserting the project has no error
 * diagnostics and by playing the authored conversation to an end in
 * Playtest, or if the browser console logs an error. The editor is served
 * by Vite's dev server started here (or the one at SITE_EDITOR_URL).
 *
 * Chrome comes from CHROME_PATH (default /usr/bin/google-chrome); nothing
 * is downloaded.
 */

import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openEditor, realErrors } from '../site/shots/lib/browser.mjs'
import { editor } from '../site/shots/lib/editor.mjs'
import { shoot } from '../site/shots/lib/annotate.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(root, 'site', 'shots')
const wanted = process.argv.slice(2)
const all = readdirSync(shotsDir).filter(f => f.endsWith('.mjs')).map(f => basename(f, '.mjs')).sort()
const names = wanted.length ? wanted : all
for (const n of names) if (!all.includes(n)) { console.error(`no such script: site/shots/${n}.mjs`); process.exit(2) }

let server = null
let url = process.env.SITE_EDITOR_URL
if (!url) {
  const { createServer } = await import('vite')
  server = await createServer({ root, logLevel: 'error', server: { port: 5299, strictPort: false } })
  await server.listen()
  url = server.resolvedUrls.local[0]
}

const failed = []
for (const name of names) {
  const t0 = Date.now()
  const mod = await import(pathToFileURL(join(shotsDir, name + '.mjs')).href)
  const meta = mod.meta ?? {}
  const { browser, page, errors } = await openEditor(url, { width: meta.width ?? 1600, height: meta.height ?? 1000, theme: 'dark' })
  const ed = editor(page)
  let count = 0
  const shot = async (file, opts) => { count++; return shoot(page, join(root, 'site', 'img', meta.page ?? name, file + '.png'), opts) }
  // a screenshot of another page (an image of something that is not the editor, annotated the same way)
  shot.on = async (other, file, opts) => { count++; return shoot(other, join(root, 'site', 'img', meta.page ?? name, file + '.png'), opts) }
  try {
    await mod.default({ page, ed, shot, url })
    if (!ed.checkedClean) throw new Error('the script did not assert that the project has no error diagnostics')
    if (!ed.playedToEnd) throw new Error('the script did not play a conversation to an end in Playtest')
    const errs = realErrors(errors)
    if (errs.length) throw new Error('the browser console reported:\n  ' + errs.join('\n  '))
    console.log(`ok   ${name} — ${count} screenshot${count === 1 ? '' : 's'}, ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  } catch (e) {
    failed.push(name)
    console.log(`FAIL ${name}: ${e.message}`)
    await page.screenshot({ path: join('/tmp', `site-shots-${name}-failure.png`) }).catch(() => {})
    console.log(`     (the page at the failure: /tmp/site-shots-${name}-failure.png)`)
  }
  await browser.close()
}
if (server) await server.close()
console.log(failed.length ? `\n${failed.length} of ${names.length} failed: ${failed.join(', ')}` : `\nall ${names.length} passed`)
process.exit(failed.length ? 1 : 0)
