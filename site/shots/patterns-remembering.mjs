/*
 * site/shots/patterns-remembering.mjs — Branching pattern 5, Remembering: a
 * dialogue-owned variable set by a Do node, a Line that reacts to it later
 * in the same conversation (variants), and a second conversation that reacts
 * to it too, played with Playtest keeping state between runs.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, addVariable, variants, playStart } from './lib/ferry.mjs'

export const meta = { page: 'patterns/remembering' }
const A = 'ferry/introductions', B = 'ferry/landing'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'ferry.knows_name', 'bool', 'dialogue')
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Introductions')
  await writeLine(ed, l1, 'You look lost.')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1, o2] = await rows(ed, A, ch)
  await ed.editText(ch, 'What is your name?', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Say nothing.'); await page.keyboard.press('Enter'); await ed.wait(250)
  const doN = await addAfter(ed, { uid: ch, row: o1 }, 'do')
  await page.click('[data-testid="do-actions-add-set"]'); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'ferry.knows_name')
  await ed.typeField('[data-testid="action-0-to"]', 'true')
  await ed.blurInspector()
  await shot('do-set', {
    crop: `${INSPECTOR} [data-testid="action-0"]`, pad: 10,
    callouts: [
      { target: `${INSPECTOR} [data-testid="action-0-target"]`, label: 'The variable to **set**.' },
      { target: `${INSPECTOR} [data-testid="action-0-to"]`, label: 'The value: an expression, here `true`.' },
    ],
  })
  const a1 = await lineAfter(ed, doN, 'Odile. Now you know.')
  const a2 = await lineAfter(ed, { uid: ch, row: o2 }, 'Suit yourself.')
  const join = await lineAfter(ed, a1, 'x')
  await variants(ed, join, [{ text: 'Hold tight. Odile has never lost a passenger.', when: 'ferry.knows_name' }, { text: 'Hold tight.' }])
  await shot('variants', {
    crop: [`${INSPECTOR} [data-testid="variant-0"]`, `${INSPECTOR} [data-testid="variant-1"]`], pad: 8,
    callouts: [
      { target: `${INSPECTOR} [data-testid="variant-0-when"]`, label: 'Variant 1 is said only when she has told you her name.' },
      { target: `${INSPECTOR} [data-testid="variant-1-text"]`, label: 'Variant 2 has no condition: it is said otherwise.' },
    ],
  })
  const end = await addAfter(ed, join, 'end')
  await ed.clickEmpty()
  await ed.show([ch, a2, join], { zoom: 0.9 })
  await ed.wire(a2, 'next', join)
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, ch, doN, a1, a2, join, end], { zoom: 0.9 })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(end), ed.nodeEl(a2)], pad: 24, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(doN), label: 'A **Do** node: it sets `ferry.knows_name` to true.' },
      { target: ed.nodeEl(join), label: 'A Line with two variants: which one is said depends on the variable.' },
    ],
  })
  await ed.projectPanel(true)
  // the second conversation
  const m1 = await newConversation(ed, B, 'The landing')
  await writeLine(ed, m1, 'x')
  await variants(ed, m1, [{ text: 'Safe ashore. Ask for Odile when you come back.', when: 'ferry.knows_name' }, { text: 'Safe ashore. Off you go.' }])
  await addAfter(ed, m1, 'end')
  await ed.assertClean()
  // play the first, then the second keeping state
  await ed.open(A)
  await playStart(ed)
  await ed.playToEnd(['What is your name?'])
  await shot('played-first', { crop: TRANSCRIPT, pad: 12 })
  await ed.open(B)
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).check(); await ed.wait(200)
  await shot('keep-state', {
    crop: `${PLAY} footer`, pad: 4,
    callouts: [{ target: `${PLAY} label:has-text("Keep state between runs")`, label: '**Keep state between runs**: the next run starts with the variables as the last run left them.' }],
  })
  await playStart(ed)
  await ed.playToEnd([])
  await shot('played-second', { crop: TRANSCRIPT, pad: 12 })
  const items = await ed.items()
  if (!items.some(i => i.k === 'line' && i.text.includes('Ask for Odile'))) throw new Error('the landing did not remember')
}
