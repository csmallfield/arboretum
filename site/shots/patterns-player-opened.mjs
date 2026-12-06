/*
 * site/shots/patterns-player-opened.mjs — Branching pattern 10,
 * Player-opened conversations: the start entry moved onto a Choice by
 * dragging its marker, so the player speaks first; the unused Line deleted.
 */
import { CANVAS, PROMPT, ferryProject, newConversation, lineAfter, addAfter, rows, playStart } from './lib/ferry.mjs'

export const meta = { page: 'patterns/player-opened' }
const A = 'ferry/ask_odile'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Asking Odile')
  await ed.clickEmpty()
  const ch = await ed.palette('choice')
  await ed.clickEmpty()
  await ed.show([l1, ch], { zoom: 1 })
  const marker = page.locator('[data-entry="start"]')
  const m = await marker.boundingBox(), t = await ed.nodeEl(ch).locator('header').boundingBox()
  await shot('drag-entry', {
    crop: [ed.nodeEl(l1), ed.nodeEl(ch), '[data-entry="start"]'], pad: 30, within: CANVAS,
    arrows: [{ from: '[data-entry="start"]', to: ed.nodeEl(ch).locator('header'), label: 'Drag the **start** marker onto the Choice.' }],
  })
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2); await page.mouse.down()
  await page.mouse.move(m.x + 60, m.y + 20, { steps: 5 })
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 12 }); await page.mouse.up(); await ed.wait(400)
  const c = await ed.conv(A)
  if (c.entries.start !== ch) throw new Error('the entry did not move: ' + JSON.stringify(c.entries))
  await ed.pick(l1)
  await page.keyboard.press('Delete'); await ed.wait(400)
  await shot('deleted-toast', {
    crop: '[class*="toast" i] >> nth=0', pad: 8, keepToasts: true,
    callouts: [{ target: '[class*="toast" i] button:has-text("Undo")', label: 'Every delete can be undone from the toast (or <kbd>Ctrl</kbd>+<kbd>Z</kbd>).' }],
  }).catch(() => {})
  const [o1] = await rows(ed, A, ch)
  await ed.editText(ch, 'When is the next crossing?', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Never mind.'); await page.keyboard.press('Enter'); await ed.wait(250)
  const [, o2] = await rows(ed, A, ch)
  const ans = await lineAfter(ed, { uid: ch, row: o1 }, 'When the lantern is lit. Same as every night.')
  const e1 = await addAfter(ed, ans, 'end')
  const e2 = await addAfter(ed, { uid: ch, row: o2 }, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([ch, ans, e1, e2], { zoom: 1 })
  await shot('finished', {
    crop: [ch, ans, e1, e2].map(u => ed.nodeEl(u)).concat(['[data-entry="start"]']), pad: 26, within: CANVAS,
    callouts: [{ target: '[data-entry="start"]', label: 'The **start** entry is on the Choice: the conversation opens with the player’s options.' }],
  })
  await playStart(ed)
  await shot('played-menu', { crop: PROMPT, pad: 8 })
  await ed.playToEnd(['When is the next crossing?'])
}
