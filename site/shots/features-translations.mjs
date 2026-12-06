/*
 * site/shots/features-translations.mjs — Feature: translations and the line
 * sheet. A locale added in Project settings, lines translated in the sheet,
 * a source edit that makes one stale, the missing one filled through a CSV
 * export and import, and the conversation played in French.
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, playStart } from './lib/ferry.mjs'

export const meta = { page: 'features/translations' }
const A = 'ferry/boarding'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Boarding the ferry')
  await writeLine(ed, l1, 'Step aboard. Mind the gap.')
  const l2 = await lineAfter(ed, l1, 'Sit on the left.')
  const l3 = await lineAfter(ed, l2, 'Hold the rail. We push off now.')
  await addAfter(ed, l3, 'end')
  const c = await ed.conv(A)
  const [u1, u2, u3] = [l1, l2, l3].map(n => c.nodes.find(x => x.uid === n).variants[0].uid)
  // a locale
  await page.click('[data-testid="open-project-settings"]'); await ed.wait(300)
  await ed.typeField('[data-testid="project-locales"]', 'fr')
  await page.keyboard.press('Tab'); await ed.wait(400)
  await shot('locales', {
    crop: [page.locator('[data-testid="project-name"]').locator('xpath=ancestor::div[contains(@class,"row")][1]'), page.locator('[data-testid="project-locales"]').locator('xpath=ancestor::div[contains(@class,"row")][1]')], pad: 14,
    callouts: [{ target: '[data-testid="project-locales"]', label: '**locales**: the languages to translate into, besides the **source locale**.' }],
  })
  // translate two lines in the sheet
  await page.click('[data-testid="open-line-sheet"]'); await ed.wait(400)
  await page.selectOption('[data-testid="doc-lines"] select[aria-label="Folder"]', 'ferry'); await ed.wait(300)
  for (const [u, t] of [[u1, 'Montez à bord. Attention à la marche.'], [u2, 'Asseyez-vous à gauche.']]) {
    await page.locator(`[aria-label="fr of ${u}"]`).click(); await page.keyboard.type(t); await page.keyboard.press('Enter'); await ed.wait(300)
  }
  // the source of the first line changes: its translation goes stale
  await page.locator(`[aria-label="text of ${u1}"]`).click(); await page.keyboard.press('End'); await page.keyboard.type(' And the ropes.'); await page.keyboard.press('Enter'); await ed.wait(400)
  const st = await page.locator('[data-testid="line-status"]').allInnerTexts()
  console.log('     statuses:', st.join(' '))
  await shot('sheet', {
    crop: [`[aria-label="text of ${u1}"]`, '[data-testid="export-shown"]', `[data-line="${u3}"] [data-testid="line-status"]`, `[aria-label="fr of ${u1}"]`], pad: 30,
    callouts: [
      { target: [`[data-line="${u1}"] [data-testid="line-status"]`, `[data-line="${u3}"] [data-testid="line-status"]`], label: 'Each line’s status in French: **stale**, **ok**, **missing**.' },
      { target: '[data-testid="export-shown"]', label: '**Export shown**: the lines as CSV, for a translator or a recording session.' },
    ],
  })
  // export, fill the missing line as a translator would, import
  const dir = mkdtempSync(join(tmpdir(), 'arb-csv-'))
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="export-shown"]')])
  const path = join(dir, 'lines.csv'); await dl.saveAs(path)
  const csv = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  const rowsCsv = csv.split('\r\n'); const hdr = rowsCsv[0].split(',')
  const i = rowsCsv.findIndex(r => r.startsWith(u3 + ','))
  const cells = rowsCsv[i].split(','); cells[hdr.indexOf('fr')] = 'Tenez la rampe. On pousse.'; rowsCsv[i] = cells.join(',')
  writeFileSync(path, rowsCsv.join('\r\n'))
  await page.setInputFiles('[data-testid="import-file"]', path); await ed.wait(400)
  await shot('import-preview', { crop: '[role="dialog"]', pad: 8 })
  await page.click('[data-testid="dialog-confirm"]'); await ed.wait(400)
  // mark the stale one reviewed after fixing it
  await page.locator(`[aria-label="fr of ${u1}"]`).click(); await page.keyboard.press('Control+A'); await page.keyboard.type('Montez à bord. Attention à la marche, et aux cordes.'); await page.keyboard.press('Enter'); await ed.wait(400)
  const st2 = await Promise.all([u1, u2, u3].map(u => page.locator(`[data-line="${u}"] [data-testid="line-status"]`).innerText()))
  if (st2.some(s => s !== 'ok')) throw new Error('statuses after import and fix: ' + st2.join(' '))
  await ed.assertClean()
  // play in French
  await ed.canvasTab()
  await playStart(ed)
  await page.selectOption(`${PLAY} [data-testid="play-locale"]`, 'fr'); await ed.wait(500)
  await ed.playToEnd([])
  await shot('played-fr', {
    crop: [`${PLAY} [data-testid="play-locale"]`, ...TRANSCRIPT], pad: 10, span: PLAY,
    callouts: [{ target: `${PLAY} [data-testid="play-locale"]`, label: 'The **locale** Playtest shows lines in.' }],
  })
}
