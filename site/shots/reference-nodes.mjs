/*
 * site/shots/reference-nodes.mjs — Reference: the eight nodes. One
 * conversation that uses every node type (Line, Choice, Do, Select, Check,
 * Call, Jump, End), each photographed on its own with its parts labelled;
 * played to an End.
 */
import { CANVAS, INSPECTOR, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, addVariable, playStart } from './lib/ferry.mjs'

export const meta = { page: 'reference/nodes' }
const A = 'ferry/all_nodes'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'ferry.trips', 'int', 'dialogue')
  await ed.canvasTab()
  // targets for the Call and the Jump
  const t1 = await newConversation(ed, 'ferry/fare_talk', 'Fare talk', 'topic')
  const tc = (await ed.conv('ferry/fare_talk')).nodes[0].uid
  const [tr] = await rows(ed, 'ferry/fare_talk', tc)
  await ed.editText(tc, 'Fine, two coins.', { row: tr })
  await addAfter(ed, { uid: tc, row: tr }, 'end')
  void t1
  const d1 = await newConversation(ed, 'ferry/departure', 'Casting off')
  await writeLine(ed, d1, 'We cast off.'); await addAfter(ed, d1, 'end')
  // the conversation with every node
  const line = await newConversation(ed, A, 'Every node')
  await ed.pick(line)
  await ed.pickFrom('field-speaker', 'odile')
  await ed.typeField('[data-testid="variant-0-text"]', 'Ready to cross?')
  await page.click('[data-testid="add-variant"]'); await ed.wait(200)
  await ed.typeField('[data-testid="variant-1-text"]', 'Back again? Ready?')
  await ed.typeField('[data-testid="variant-0-when"]', 'ferry.trips == 0')
  await ed.blurInspector()
  const choice = await addAfter(ed, line, 'choice')
  const [y] = await rows(ed, A, choice)
  await ed.editText(choice, 'Yes.', { row: y, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Not yet.'); await page.keyboard.press('Enter'); await ed.wait(200)
  const [, n] = await rows(ed, A, choice)
  const doN = await addAfter(ed, { uid: choice, row: y }, 'do')
  await page.click('[data-testid="do-actions-add-set"]'); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'ferry.trips'); await page.selectOption('[data-testid="action-0-op"]', '+='); await ed.wait(150)
  await ed.typeField('[data-testid="action-0-to"]', '1'); await ed.blurInspector()
  const sel = await addAfter(ed, doN, 'select')
  await ed.typeField('[data-testid="case-0-when"]', 'ferry.trips > 3'); await ed.blurInspector()
  const [s1, s2] = await rows(ed, A, sel)
  const endRegular = await addAfter(ed, { uid: sel, row: s1 }, 'end')
  await ed.typeField('[data-testid="field-result"]', 'regular'); await ed.blurInspector()
  const chk = await addAfter(ed, { uid: sel, row: s2 }, 'check')
  await ed.typeField('[data-testid="field-input"]', '2'); await ed.typeField('[data-testid="field-difficulty"]', '10'); await ed.blurInspector()
  await ed.pickOutcome(chk, 'success')
  await page.click('[data-testid="palette"] [data-type="call"]'); await ed.wait(300)
  await page.keyboard.type('fare_talk'); await page.keyboard.press('Enter'); await ed.wait(400)
  const call = (await ed.selected())[0]
  const endPaid = await addAfter(ed, call, 'end')
  await ed.pickOutcome(chk, 'failure')
  await page.click('[data-testid="palette"] [data-type="jump"]'); await ed.wait(300)
  await page.keyboard.type('departure'); await page.keyboard.press('Enter'); await ed.wait(400)
  const jump = (await ed.selected())[0]
  const endNo = await addAfter(ed, { uid: choice, row: n }, 'end')
  await ed.typeField('[data-testid="field-result"]', 'stayed'); await ed.blurInspector()
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await page.click('[aria-label="Auto-layout"]'); await ed.wait(400)
  await ed.show([], { zoom: 0.8 })
  const all = (await ed.conv(A)).nodes.map(x => ed.nodeEl(x.uid))
  await shot('all', { crop: all, pad: 20, within: CANVAS })
  const one = async (name, uid, callouts, zoom = 1.6) => {
    await ed.show([uid], { zoom })
    await shot(name, { crop: ed.nodeEl(uid), pad: 46, within: CANVAS, callouts })
  }
  const P = (uid, port) => `[data-item-id="${uid}"] [data-port="${port}"]`
  await one('line', line, [
    { target: `[data-item-id="${line}"] header`, label: 'The header: type, pick mode, problem count.' },
    { target: `[data-item-id="${line}"] [class*="speaker" i] >> nth=0`, label: 'The **speaker**.' },
    { target: `[data-item-id="${line}"] [class*="variant"] >> nth=0`, label: 'The first **variant**, with its **when**.' },
    { target: P(line, 'next'), label: 'The **next** port.' },
  ])
  await one('choice', choice, [
    { target: ed.rowEl(choice, y), label: 'An **option** row; its port on the right is its output.' },
    { target: P(choice, 'otherwise'), label: 'The **otherwise** port: taken when no option is open.' },
  ])
  await one('do', doN, [
    { target: `[data-item-id="${doN}"] [class*="action" i] >> nth=0`, label: 'An action: a **set** (or a command).' },
    { target: P(doN, 'next'), label: 'The **next** port.' },
  ])
  await one('select', sel, [
    { target: ed.rowEl(sel, s1), label: 'A **case** with its **when**, and its port.' },
    { target: ed.rowEl(sel, s2), label: 'The default case (**else**).' },
  ])
  await one('check', chk, [
    { target: [`[data-item-id="${chk}"] [class*="rows"] > div:nth-child(1)`, `[data-item-id="${chk}"] [class*="rows"] > div:nth-child(2)`], label: 'The **model**, **input** and **difficulty**, and the **retry** mode.' },
    { target: `[data-item-id="${chk}"] [class*="outcome"] >> text=success`, label: 'One port per **outcome** of the model.' },
  ])
  await one('call', call, [
    { target: `[data-item-id="${call}"] button >> nth=0`, label: 'The **target** conversation (click to open it).' },
    { target: P(call, 'next'), label: '**next**: where the conversation continues after the call returns.' },
  ])
  await one('jump', jump, [{ target: `[data-item-id="${jump}"] button >> nth=0`, label: 'The **target**. No output: a Jump does not come back.' }])
  await one('end', endRegular, [{ target: `[data-item-id="${endRegular}"]`, label: 'The **result** (optional): reported to the game, or to the caller as `result`.', inside: true }])
  await ed.projectPanel(true)
  await playStart(ed)
  await ed.playToEnd(['Yes.', 'force:success', 'Fine, two coins.'])
  void INSPECTOR; void endPaid; void endNo; void lineAfter
}
