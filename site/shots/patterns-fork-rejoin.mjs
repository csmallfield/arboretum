/*
 * site/shots/patterns-fork-rejoin.mjs — Branching pattern 2, Fork and
 * rejoin: a Choice whose two branches meet again at one Line, and a later
 * Line gated on seen() of one option, so the conversation remembers which
 * branch was taken.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PROMPT, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows } from './lib/ferry.mjs'

export const meta = { page: 'patterns/fork-rejoin' }
const A = 'ferry/fare'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Paying the fare')
  await writeLine(ed, l1, 'Two coins, or a song. The river takes either.')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1, o2] = await rows(ed, A, ch)
  await ed.editText(ch, 'Two coins. Here.', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('I will sing for it.'); await page.keyboard.press('Enter'); await ed.wait(250)
  const a = await lineAfter(ed, { uid: ch, row: o1 }, 'Coins it is. Warm ones, too.')
  const b = await lineAfter(ed, { uid: ch, row: o2 }, 'Go on, then. Something slow.')
  const join = await lineAfter(ed, a, 'Sit down. We cast off.')
  await ed.clickEmpty()
  await ed.show([ch, a, b, join], { zoom: 0.85 })
  await ed.wire(b, 'next', join)
  const p1 = await ed.nodeEl(b).locator('[data-port="next"]').boundingBox()
  void p1
  await shot('rejoin-wire', {
    crop: [ed.nodeEl(a), ed.nodeEl(b), ed.nodeEl(join)], pad: 30, within: CANVAS,
    arrows: [{ from: `[data-item-id="${b}"] [data-port="next"]`, to: `[data-item-id="${join}"] [class*="portIn"]`, label: 'Drag from the second branch’s **next** port (the dot on its right edge) and drop on the Line where the branches meet.' }],
  })
  const after = await lineAfter(ed, join, 'And hum it again on the way. The water likes it.')
  await ed.pick(after)
  await ed.typeField('[data-testid="field-when"]', 'seen(sing')
  await ed.wait(300)
  await shot('seen-completion', {
    crop: [`${INSPECTOR} [data-testid="field-when"]`, '[data-testid="completions"]'], pad: 12,
    callouts: [{ target: '[data-testid="completions"] [aria-selected="true"], [data-testid="completions"] li >> nth=0', label: 'The option *I will sing for it.*, found by its text. **Enter** inserts its uid.' }],
  })
  await page.keyboard.press('Enter'); await ed.wait(200)
  await ed.blurInspector()
  const end = await addAfter(ed, after, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, ch, a, b, join, after, end], { zoom: 0.9 })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(end), ed.nodeEl(b)], pad: 24, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(ch), label: 'The **fork**: one Choice, one output per option.' },
      { target: ed.nodeEl(join), label: 'The **rejoin**: both branches lead here.' },
      { target: ed.nodeEl(after), label: 'A Line with a **when**: said only if the song was chosen, skipped otherwise.' },
    ],
  })
  await ed.projectPanel(true)
  await ed.openPlay()
  await ed.playToEnd(['I will sing for it.'])
  await shot('played-sing', { crop: TRANSCRIPT, pad: 12 })
  await ed.playButton('↻ Restart')
  await ed.playToEnd(['Two coins. Here.'])
  await shot('played-coins', { crop: TRANSCRIPT, pad: 12 })
  void PROMPT
}
