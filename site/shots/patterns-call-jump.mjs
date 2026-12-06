/*
 * site/shots/patterns-call-jump.mjs — Branching pattern 9, Reuse with Call
 * and Jump: a topic with a parameter that ends with a result, a scene that
 * calls it with an argument and branches on the result, and a Jump into
 * another conversation that does not come back.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, playStart } from './lib/ferry.mjs'

export const meta = { page: 'patterns/call-jump' }
const T = 'ferry/haggle', S = 'ferry/bargain', D = 'ferry/departure'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  // the shared topic
  await newConversation(ed, T, 'Haggling over the fare', 'topic')
  await page.fill(`${INSPECTOR} [data-testid="add-param"] input, ${INSPECTOR} input[placeholder="new param"]`, 'asking')
  await page.locator(`${INSPECTOR} input[placeholder="new param"]`).press('Enter').catch(() => {})
  await ed.wait(300)
  if (!(await page.locator(`${INSPECTOR} [data-testid="param-asking"]`).count())) { await page.locator(`${INSPECTOR} input[placeholder="new param"] >> xpath=following-sibling::button[1]`).click(); await ed.wait(300) }
  const def = page.locator(`${INSPECTOR} [data-testid="param-asking"] input[placeholder="no default"]`)
  await def.fill('2'); await def.press('Tab'); await ed.wait(300)
  await shot('param', {
    crop: `${INSPECTOR} [data-testid="param-asking"]`, pad: 12, span: INSPECTOR,
    callouts: [{ target: `${INSPECTOR} [data-testid="param-asking"]`, label: 'A **param** named *asking*: an **int** with the default **2**.' }],
  })
  const tc = await ed.conv(T)
  const ch = tc.nodes.find(n => n.type === 'choice').uid
  const [o1] = await rows(ed, T, ch)
  await ed.editText(ch, 'That is too much.', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Fine, {asking} coins.'); await page.keyboard.press('Enter'); await ed.wait(250)
  const [, o2] = await rows(ed, T, ch)
  const counter = await lineAfter(ed, { uid: ch, row: o1 }, '{asking - 1}, then. Not a coin less.')
  const endDeal = await addAfter(ed, counter, 'end')
  await ed.typeField('[data-testid="field-result"]', 'deal')
  await ed.blurInspector()
  const endPaid = await addAfter(ed, { uid: ch, row: o2 }, 'end')
  await ed.typeField('[data-testid="field-result"]', 'paid')
  await ed.blurInspector()
  await shot('result', {
    crop: `${INSPECTOR} [data-testid="field-result"]`, pad: 14, span: INSPECTOR,
    callouts: [{ target: `${INSPECTOR} [data-testid="field-result"]`, label: 'The End’s **result**: what the caller reads as `result`.' }],
  })
  // the conversation it jumps to
  const d1 = await newConversation(ed, D, 'Casting off')
  await writeLine(ed, d1, 'Hold on to something. We cast off.')
  await addAfter(ed, d1, 'end')
  // the scene that calls it
  const l1 = await newConversation(ed, S, 'Bargaining')
  await writeLine(ed, l1, 'Three coins tonight. The fog costs extra.')
  await ed.pick(l1)
  await page.click('[data-testid="palette"] [data-type="call"]'); await ed.wait(300)
  await shot('target-prompt', {
    crop: '[data-testid="target-prompt"]', pad: 10,
    callouts: [{ target: '[data-testid="target-prompt"]', inside: true, label: 'A new Call asks for its target first: type to filter, **Enter** to pick.' }],
  })
  await page.keyboard.type('haggle'); await page.keyboard.press('Enter'); await ed.wait(400)
  const call = (await ed.selected())[0]
  await ed.typeField('[data-testid="arg-asking"]', '3')
  await ed.blurInspector()
  await shot('call-inspector', {
    crop: [`${INSPECTOR} [data-testid="field-target"]`, `${INSPECTOR} [data-testid="arg-asking"]`], pad: 14, span: INSPECTOR,
    callouts: [
      { target: `${INSPECTOR} [data-testid="field-target"]`, label: '**target**: the conversation to run.' },
      { target: `${INSPECTOR} [data-testid="arg-asking"]`, label: 'The argument for its param *asking*: an expression, here `3`.' },
    ],
  })
  const sel = await addAfter(ed, call, 'select')
  await ed.typeField('[data-testid="case-0-when"]', "result == 'deal'")
  await ed.blurInspector()
  const [c1, c2] = await rows(ed, S, sel)
  const okDeal = await lineAfter(ed, { uid: sel, row: c1 }, 'A deal is a deal. Sit down.')
  const e1 = await addAfter(ed, okDeal, 'end')
  const paid = await lineAfter(ed, { uid: sel, row: c2 }, 'Generous of you.')
  await ed.pick(paid)
  await page.click('[data-testid="palette"] [data-type="jump"]'); await ed.wait(300)
  await page.keyboard.type('departure'); await page.keyboard.press('Enter'); await ed.wait(400)
  const jump = (await ed.selected())[0]
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, call, sel, okDeal, paid, e1, jump], { zoom: 1 })
  await shot('finished', {
    crop: [l1, call, sel, okDeal, paid, e1, jump].map(u => ed.nodeEl(u)), pad: 22, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(call), label: 'A **Call**: runs *ferry/haggle* with `asking = 3`, then continues here.' },
      { target: ed.rowEl(sel, c1), label: 'Right after the Call, `result` holds the End’s result.' },
      { target: ed.nodeEl(jump), label: 'A **Jump**: goes on in *ferry/departure* and never comes back.' },
    ],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await ed.playToEnd(['That is too much.'])
  await shot('played-deal', { crop: TRANSCRIPT, pad: 12 })
  await ed.playButton('↻ Restart')
  await ed.playToEnd(['Fine, 3 coins.'])
  await shot('played-paid', { crop: TRANSCRIPT, pad: 12 })
  void endDeal; void endPaid
}
