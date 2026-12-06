/*
 * site/shots/features-files-git.mjs — Feature: working with files and git.
 * The project saved into a folder (the editor's real save path, with a
 * private-file-system folder standing in for the browser's folder picker),
 * the files it wrote and their canonical form, a change made on disk (as
 * by git pull) picked up when the window regains focus, and the working
 * copy surviving a reload.
 */
import { CANVAS, TOOLBAR, ferryProject, newConversation, writeLine, lineAfter, addAfter, playStart } from './lib/ferry.mjs'

export const meta = { page: 'features/files-git' }
const A = 'ferry/boarding'
const F = 'lantern-ferry'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Boarding the ferry')
  await writeLine(ed, l1, 'Step aboard. Mind the gap.')
  const l2 = await lineAfter(ed, l1, 'Hold the rail. We push off now.')
  await addAfter(ed, l2, 'end')
  await ed.assertClean()
  await ed.fakeFolderPicker(F)
  await page.click('text=File ▾'); await ed.wait(250)
  await shot('file-menu', { crop: '[role="menu"]', pad: 8, callouts: [{ target: '[role="menu"] >> text=Save', label: '**Save** (<kbd>Ctrl</kbd>+<kbd>S</kbd>): writes the changed files. In browser storage it first asks for a folder.' }, { target: '[role="menu"] >> text=Open folder…', label: '**Open folder…**: open a project folder from disk.' }] })
  await page.keyboard.press('Escape'); await ed.wait(150)
  await page.keyboard.press('Control+s'); await ed.wait(400)
  await page.click('[data-testid="dialog-confirm"]'); await ed.wait(800)
  const files = await ed.folderListing(F)
  console.log('     files:', files.join(' '))
  for (const f of ['project.json', 'schema/core.schema.json', 'entities/cast.entities.json', 'dialogue/start.conv.json', 'dialogue/start.layout.json', 'dialogue/ferry/boarding.conv.json', 'dialogue/ferry/boarding.layout.json']) if (!files.includes(f)) throw new Error('missing ' + f)
  const text = await ed.text('dialogue/ferry/boarding.conv.json')
  for (const s of ['  "format": "bdf",\n  "version": "0.4",\n  "uid": "c_', '  "title": "Boarding the ferry",\n  "entries": {\n    "start": "n_', '      "type": "line",\n      "speaker": "odile",\n      "variants": [\n        {\n          "uid": "l_', '          "text": "Step aboard. Mind the gap."\n']) if (!text.includes(s)) throw new Error('canonical form changed: ' + s)
  if (await ed.text('dialogue/ferry/boarding.layout.json').then(t => !t.includes('"positions"'))) throw new Error('layout has no positions')
  await shot('saved', {
    crop: `${TOOLBAR} > div[class*="left"]`, pad: 6,
    callouts: [{ target: `${TOOLBAR} span[class*="saveState"]`, label: 'Saved: every file is on disk.' }],
  })
  // a change on disk, as git pull would make it
  await page.evaluate(async ([name, from, to]) => {
    const root = await navigator.storage.getDirectory()
    const d = await (await (await root.getDirectoryHandle(name)).getDirectoryHandle('dialogue')).getDirectoryHandle('ferry')
    const h = await d.getFileHandle('boarding.conv.json')
    const t = await (await h.getFile()).text()
    const w = await h.createWritable(); await w.write(t.replace(from, to)); await w.close()
  }, [F, 'Hold the rail. We push off now.', 'Hold the rail, and your hat. We push off now.'])
  await ed.wait(300)
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await ed.wait(800)
  await shot('reloaded-from-disk', {
    crop: '[aria-label="Notifications"]', pad: 8, keepToasts: true,
  })
  const after = (await ed.conv(A)).nodes.find(n => n.uid === l2).variants[0].text
  if (!after.includes('your hat')) throw new Error('the change on disk was not picked up: ' + after)
  // the working copy survives a reload
  await page.reload(); await page.waitForSelector('[data-testid="canvas"]'); await ed.wait(900)
  const back = await page.evaluate(() => window.__arboretum.project.getState().doc.project.config.name)
  if (back !== 'Lantern Ferry') throw new Error('after a reload the project is ' + back)
  await ed.open(A)
  await playStart(ed)
  await ed.playToEnd([])
  await ed.assertClean()
  void CANVAS
}
