/*
 * site/shots/patterns-gated.mjs — Branching pattern 4, Gated options: an
 * option shown locked when it is not affordable (lock), one hidden until it
 * applies (hide), an option that costs something (a set in its do), and the
 * otherwise the editor asks for once every option is gated.
 */
import { CANVAS, INSPECTOR, PROMPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, addVariable, setState, dialogueTab } from './lib/ferry.mjs'
import { rowOf } from './lib/ferry.mjs'

export const meta = { page: 'patterns/gated' }
const A = 'ferry/gate'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'coins', 'int', 'game', { access: 'read_write' })
  await shot('variable-coins', {
    crop: [rowOf(page, '[data-testid="var-name"]'), rowOf(page, '[data-testid="var-doc"]')], pad: 16,
    callouts: [
      { target: '[data-testid="var-owner"]', label: '**owner: game** — the game keeps the value; dialogue asks for it.' },
      { target: '[data-testid="var-access"]', label: '**access: read_write** — dialogue may change it (spend coins).' },
    ],
  })
  await addVariable(ed, 'ferry.has_token', 'bool', 'dialogue')
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'At the gate')
  await writeLine(ed, l1, 'Two coins to cross. No coins, no crossing.')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1, o2] = await rows(ed, A, ch)
  await ed.editText(ch, 'Here, two coins.', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('I have a ferryman’s token.'); await page.keyboard.press('Tab'); await ed.wait(200)
  await page.keyboard.press('Control+A'); await page.keyboard.type('Could I cross for a story?'); await page.keyboard.press('Enter'); await ed.wait(250)
  const [, , o3] = await rows(ed, A, ch)
  const r1 = await lineAfter(ed, { uid: ch, row: o1 }, 'Two coins. Climb in.')
  const e1 = await addAfter(ed, r1, 'end')
  const r2 = await lineAfter(ed, { uid: ch, row: o2 }, 'A token. Free passage, then.')
  const e2 = await addAfter(ed, r2, 'end')
  const r3 = await lineAfter(ed, { uid: ch, row: o3 }, 'A story, then. Make it a long one.')
  const e3 = await addAfter(ed, r3, 'end')
  await ed.pick(ch)
  // option 1: affordable or locked, and it costs two coins
  await ed.typeField('[data-testid="option-0-when"]', 'coins >= 2')
  await ed.blurInspector()
  await page.selectOption('[data-testid="option-0-unavailable"]', 'lock'); await ed.wait(300)
  await page.locator(`${INSPECTOR} [data-testid="option-0"] summary`).first().click(); await ed.wait(200)
  await page.click('[data-testid="option-0-actions-add-set"]'); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'coins')
  await page.selectOption('[data-testid="action-0-op"]', '-='); await ed.wait(200)
  await ed.typeField('[data-testid="action-0-to"]', '2')
  await ed.blurInspector()
  await shot('option-gated', {
    crop: `${INSPECTOR} [data-testid="option-0"]`, pad: 8,
    callouts: [
      { target: `${INSPECTOR} [data-testid="option-0-when"]`, label: '**when**: offered only while this is true.' },
      { target: `${INSPECTOR} [data-testid="option-0-unavailable"]`, label: '**show locked**: offered but not selectable while the condition is false. The default leaves the option out.' },
      { target: `${INSPECTOR} [data-testid="action-0"]`, label: 'The option’s **do**: picking it takes two coins.' },
    ],
  })
  // option 2: hidden until the token is had; option 3: only when you cannot pay
  await ed.typeField('[data-testid="option-1-when"]', 'ferry.has_token')
  await ed.blurInspector()
  await ed.typeField('[data-testid="option-2-when"]', 'coins < 2')
  await ed.blurInspector()
  await ed.settle()
  await shot('soft-lock', {
    crop: `${INSPECTOR} [data-testid="node-diagnostics"]`, pad: 8,
    callouts: [{ target: `${INSPECTOR} [data-testid="quick-fix"]:has-text("otherwise")`, label: 'The quick fix: an **otherwise** that ends.' }],
  })
  await page.click(`${INSPECTOR} [data-testid="quick-fix"]:has-text("otherwise")`); await ed.wait(400)
  await ed.assertClean()
  const c = await ed.conv(A)
  const otherEnd = c.nodes.find(n => n.uid === ch).otherwise
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, ch, r1, r2, r3, e1, e2, e3, otherEnd], { zoom: 0.9 })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(e1), ed.nodeEl(e3), ed.nodeEl(otherEnd)], pad: 24, within: CANVAS,
    callouts: [
      { target: ed.rowEl(ch, o1), label: 'Gated and **locked**: the canvas shows **when** and **lock** on the row.' },
      { target: ed.rowEl(ch, o2), label: 'Gated and hidden.' },
      { target: `[data-item-id="${ch}"] [data-port="otherwise"]`, label: '**otherwise**: taken when no option is open.' },
    ],
  })
  await ed.projectPanel(true)
  await ed.openPlay()
  await ed.advanceLines()
  await shot('played-locked', {
    crop: PROMPT, pad: 8,
    callouts: [{ target: `${PROMPT} button:has-text("Here, two coins.")`, label: 'No coins: the paid option is shown **locked**. The token option is hidden.' }],
  })
  await ed.playToEnd(['Could I cross for a story?'])
  // with five coins
  await ed.playButton('↻ Restart')
  await setState(ed, 'coins', 5)
  await shot('state-coins', {
    crop: [`${PLAY} h4:has-text("Game-owned")`, `${PLAY} [aria-label="coins"]`], pad: 12,
    callouts: [{ target: `${PLAY} [aria-label="coins"]`, label: 'The **coins** the game would supply, set to 5 for this run.' }],
  })
  await dialogueTab(ed)
  await ed.advanceLines()
  await shot('played-paid', { crop: PROMPT, pad: 8 })
  await ed.playToEnd(['Here, two coins.'])
  await setState(ed, 'coins', 3).catch(() => {})
  await dialogueTab(ed)
}
