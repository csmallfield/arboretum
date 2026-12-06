/*
 * site/shots/features-refactoring.mjs — Feature: refactoring and search. A
 * variable renamed (every use rewritten), its usages listed, Find usages
 * from the project tree, search and replace in line text with a preview,
 * and two Lines extracted into a new conversation that the old one calls.
 */
import { CANVAS, ferryProject, newConversation, writeLine, lineAfter, addAfter, addVariable, playStart } from './lib/ferry.mjs'

export const meta = { page: 'features/refactoring' }
const A = 'ferry/small_talk'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'ferry.trips', 'int', 'dialogue')
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Small talk')
  await writeLine(ed, l1, 'That is {ferry.trips} crossings this week.')
  await ed.pick(l1)
  await page.click('[data-testid="node-actions-add-set"]'); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'ferry.trips')
  await page.selectOption('[data-testid="action-0-op"]', '+='); await ed.wait(200)
  await ed.typeField('[data-testid="action-0-to"]', '1'); await ed.blurInspector()
  const l2 = await lineAfter(ed, l1, 'The river is quiet tonight.')
  const l3 = await lineAfter(ed, l2, 'Quiet rivers keep their secrets.')
  const l4 = await lineAfter(ed, l3, 'Here we are. Mind the step.')
  await addAfter(ed, l4, 'end')
  await ed.assertClean()
  // rename a variable
  await ed.openDoc('tree-doc-variables')
  await page.locator('[data-doc-item="ferry.trips"]').click(); await ed.wait(250)
  await shot('usages', {
    crop: [page.locator('[data-testid="var-name"]').locator('xpath=ancestor::div[contains(@class,"row")][1]'), '[data-testid="usages"]'], pad: 14,
    callouts: [{ target: '[data-testid="usages"]', label: 'Every use of the variable, as links: a text placeholder and a set action.', inside: true }],
  })
  const f = page.locator('[data-testid="var-name"]'); await f.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('ferry.crossings'); await page.keyboard.press('Enter'); await ed.wait(500)
  const c = await ed.conv(A)
  const n1 = c.nodes.find(n => n.uid === l1)
  if (!n1.variants[0].text.includes('{ferry.crossings}') || n1.do[0].set !== 'ferry.crossings') throw new Error('rename did not rewrite the uses')
  // find usages from the tree
  await page.locator('aside[aria-label="Project"] button[title="ferry.crossings"]').click({ button: 'right' }); await ed.wait(200)
  await shot('tree-menu', { crop: '[role="menu"]', pad: 8, callouts: [{ target: '[role="menu"] >> text=Find usages', label: '**Find usages**' }, { target: '[role="menu"] >> text=Rename…', label: '**Rename…**: the same refactoring, from anywhere a name appears.' }] })
  await page.locator('[role="menu"] >> text=Find usages').click(); await ed.wait(400)
  await shot('find-usages', { crop: ['[data-testid="usages-tab"]', '[data-testid="usage-hit"] >> nth=-1'], pad: 10, span: '[data-testid="search-panel"]' })
  await page.click('[aria-label="Close search"]').catch(() => {}); await ed.wait(200)
  // search and replace
  await ed.canvasTab()
  await page.keyboard.press('Control+Shift+F'); await ed.wait(300)
  await page.locator('[data-testid="search-panel"] button', { hasText: /^Project$/ }).click().catch(() => {}); await ed.wait(200)
  await page.fill('[data-testid="search-input"]', 'quiet'); await ed.wait(400)
  await page.click('[data-testid="search-panel"] button[title="Match case"]'); await ed.wait(300)
  await page.fill('[data-testid="replace-input"]', 'still'); await ed.wait(200)
  await shot('search', {
    crop: ['[data-testid="search-input"]', '[data-testid="search-hit"] >> nth=-1'], pad: 12, span: '[data-testid="search-panel"]',
    callouts: [
      { target: '[data-testid="search-input"]', label: 'Search line text, names, expressions, notes and uids; filter by kind, folder, speaker and tag.' },
      { target: '[data-testid="search-panel"] button[title="Match case"]', label: '**Aa**, match case: only *quiet*, not *Quiet*.' },
      { target: '[data-testid="replace-go"]', label: '**Replace** in line text, with a preview first.' },
    ],
  })
  await page.click('[data-testid="replace-go"]'); await ed.wait(300)
  await shot('replace-preview', { crop: '[role="dialog"]', pad: 8 })
  await page.click('[data-testid="dialog-confirm"]'); await ed.wait(400)
  await page.click('[aria-label="Close search"]').catch(() => {}); await ed.wait(200)
  const t2 = (await ed.conv(A)).nodes.find(n => n.uid === l2).variants[0].text
  if (t2 !== 'The river is still tonight.') throw new Error('replace: ' + t2)
  // extract two lines into a topic
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([], { zoom: 0.9 })
  await ed.pick(l2)
  await ed.nodeEl(l3).locator('header').click({ modifiers: ['Shift'] }); await ed.wait(200)
  await ed.nodeEl(l2).locator('header').click({ button: 'right' }); await ed.wait(250)
  await shot('extract-menu', {
    crop: ['[role="menu"]', ed.nodeEl(l2), ed.nodeEl(l3)], pad: 14,
    callouts: [{ target: '[role="menu"] >> text=Extract to topic/scene…', label: '**Extract to topic/scene…** on the two selected Lines.' }],
  })
  await page.locator('[role="menu"] >> text=Extract to topic/scene…').click(); await ed.wait(300)
  await page.fill('[data-testid="dialog-address"]', 'ferry/river_musings'); await page.fill('[data-testid="dialog-title"]', 'River musings')
  await page.click('[data-testid="dialog-confirm"]'); await ed.wait(600)
  const after = await ed.conv(A)
  const call = after.nodes.find(n => n.type === 'call' && n.target === 'ferry/river_musings')
  if (!call) throw new Error('no Call left behind')
  await ed.clickEmpty()
  await ed.show([], { zoom: 1 })
  await shot('extracted', {
    crop: after.nodes.map(n => ed.nodeEl(n.uid)), pad: 20, within: CANVAS,
    callouts: [{ target: ed.nodeEl(call.uid), label: 'The two Lines moved to *ferry/river_musings*; a Call to it took their place.' }],
  })
  await ed.projectPanel(true)
  await ed.assertClean()
  await playStart(ed)
  const items = await ed.playToEnd([])
  const lines = items.filter(i => i.k === 'line').map(i => i.text)
  if (lines.join('|') !== 'That is 1 crossings this week.|The river is still tonight.|Quiet rivers keep their secrets.|Here we are. Mind the step.') throw new Error('played: ' + lines.join(' | '))
}
