/*
 * site/shots/patterns-hub.mjs — Branching pattern 3, Hub and spoke: a
 * Choice the player returns to, two topics that disappear once asked
 * (once), a way out that is always open, and the return stubs the canvas
 * draws for the wires back to the menu.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PROMPT, TOOLBAR, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows } from './lib/ferry.mjs'

export const meta = { page: 'patterns/hub' }
const A = 'ferry/questions'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Questions on the water')
  await writeLine(ed, l1, 'Ask, if you must. The crossing is long.')
  const hub = await addAfter(ed, l1, 'choice')
  let [o1, o2] = await rows(ed, A, hub)
  await ed.editText(hub, 'Who are you?', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Is the river safe tonight?'); await page.keyboard.press('Tab'); await ed.wait(200)
  await page.keyboard.press('Control+A'); await page.keyboard.type('Nothing more.'); await page.keyboard.press('Enter'); await ed.wait(250)
  const [, , o3] = await rows(ed, A, hub)
  await ed.pick(hub)
  await page.check('[data-testid="option-0-once"]'); await ed.wait(150)
  await page.check('[data-testid="option-1-once"]'); await ed.wait(250)
  await shot('once', {
    crop: [`${INSPECTOR} [data-testid="option-0"]`, `${INSPECTOR} [data-testid="option-1"]`], pad: 10,
    callouts: [
      { target: page.locator(`${INSPECTOR} [data-testid="option-0-once"]`).locator("xpath=.."), label: '**once**: the option disappears after it has been picked.' },
      { target: page.locator(`${INSPECTOR} [data-testid="option-1-once"]`).locator("xpath=.."), label: 'The second topic is **once** too.' },
    ],
  })
  const a1 = await lineAfter(ed, { uid: hub, row: o1 }, 'Odile. I have rowed this river for thirty years.')
  const a2 = await lineAfter(ed, { uid: hub, row: o2 }, 'Safe enough, if you keep your hands inside the boat.')
  const bye = await lineAfter(ed, { uid: hub, row: o3 }, 'Then hush, and watch the lantern.')
  const end = await addAfter(ed, bye, 'end')
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([hub, a1, a2, bye], { zoom: 0.9 })
  await ed.wire(a1, 'next', hub)
  await ed.wire(a2, 'next', hub)
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([l1, hub, a1, a2, bye, end], { zoom: 0.95 })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(end), ed.nodeEl(a2)], pad: 28, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(hub), label: 'The **hub**: a Choice the topics lead back to.' },
      { target: `[data-item-id="${hub}"] [data-testid="returns-badge"]`, label: '**returns: 2** — two wires come back to this menu.' },
      { target: page.locator('[data-testid="return-stub"]').first(), label: 'A **return stub**: the wire back to the hub, drawn short so the graph stays readable.' },
      { target: ed.nodeEl(bye), label: 'The way out, always open, so the menu never traps the player.' },
    ],
  })
  await shot('toggle', { crop: `${TOOLBAR} > div[class*="center"]`, pad: 4, callouts: [{ target: `${TOOLBAR} [data-testid="toggle-return-wires"]`, label: '**Show return wires**' }] })
  await page.click('[data-testid="toggle-return-wires"]'); await ed.wait(350)
  await shot('full-wires', {
    crop: [ed.nodeEl(l1), ed.nodeEl(end), ed.nodeEl(a2)], pad: 28, within: CANVAS,
  })
  await page.click('[data-testid="toggle-return-wires"]'); await ed.wait(250)
  await ed.projectPanel(true)
  await ed.openPlay()
  await ed.choose('Who are you?')
  await ed.advanceLines()
  await shot('played-once', {
    crop: PROMPT, pad: 8,
    callouts: [{ target: `${PROMPT} ol`, label: '*Who are you?* is gone: it was **once**, and it has been asked.', inside: true }],
  })
  await ed.playToEnd(['Is the river safe tonight?', 'Nothing more.'])
  await shot('played', { crop: TRANSCRIPT, pad: 12 })
}
