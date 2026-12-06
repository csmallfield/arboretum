/*
 * site/shots/kinds-topic.mjs — Conversation kind: Topic. A topic set (a
 * topic whose start is a Choice) included in two characters' menus, its
 * memory per partner; and a generic topic with a role, called with the role
 * bound to the partner.
 */
import { CANVAS, INSPECTOR, STRIP, TRANSCRIPT, PROMPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, playStart } from './lib/ferry.mjs'

export const meta = { page: 'kinds/topic' }
const T = 'ferry/river_talk', R = 'ferry/thanks', O = 'ferry/odile_menu', P = 'ferry/pim_menu'

async function partnerChar(ed) { await ed.clickEmpty(); await ed.page.selectOption('[data-testid="conv-partner"]', 'ref:Character'); await ed.wait(300) }

async function menu(ed, page, address, title, opener) {
  const l1 = await newConversation(ed, address, title)
  await partnerChar(ed)
  await writeLine(ed, l1, opener, 'partner')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1] = await rows(ed, address, ch)
  await ed.editText(ch, 'Goodbye.', { row: o1 })
  await ed.pick(ch)
  await page.locator(`${INSPECTOR} [data-testid="option-1"] button:has-text("×")`).click(); await ed.wait(250)
  await page.click(`${INSPECTOR} [data-testid="add-include"]`); await ed.wait(300)
  const pick = page.locator(`${INSPECTOR} [data-testid^="include-"][data-testid$="-topic"]`).first()
  await pick.click(); await ed.wait(120); await page.keyboard.type('river_talk'); await page.keyboard.press('Enter'); await ed.wait(300)
  return { l1, ch, o1 }
}

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await ed.addEntity('pim', 'Character', 'Pim')
  await ed.canvasTab()
  // the shared topic set
  await newConversation(ed, T, 'Talk about the river', 'topic')
  await partnerChar(ed)
  await page.selectOption(`${INSPECTOR} select:has(option[value="per_partner"])`, 'per_partner'); await ed.wait(300)
  const tc = (await ed.conv(T)).nodes[0].uid
  const [t1] = await rows(ed, T, tc)
  await ed.editText(tc, 'Where does the river go?', { row: t1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Is it deep?'); await page.keyboard.press('Enter'); await ed.wait(250)
  const [, t2] = await rows(ed, T, tc)
  await ed.pick(tc); await page.check('[data-testid="option-1-once"]'); await ed.wait(250)
  const a1 = await lineAfter(ed, { uid: tc, row: t1 }, 'To the sea, in the end. Everything does.', 'partner')
  await addAfter(ed, a1, 'end')
  const a2 = await lineAfter(ed, { uid: tc, row: t2 }, 'Deeper than you would like.', 'partner')
  await addAfter(ed, a2, 'end')
  await ed.clickEmpty()
  await ed.show([], { zoom: 1, align: 'top' })
  await shot('topic-set', {
    crop: [...(await ed.conv(T)).nodes.map(n => ed.nodeEl(n.uid)), STRIP], pad: 16, within: CANVAS,
    callouts: [
      { target: STRIP, label: '**TOPIC**, with partner **ref:Character** and memory **per_partner**.' },
      { target: ed.nodeEl(tc), label: 'Its start is a Choice: these options are what other menus include. No **otherwise** is needed here.' },
    ],
  })
  // a generic topic with a role
  const r1 = await newConversation(ed, R, 'Thanks', 'topic')
  await ed.clickEmpty()
  await page.fill(`${INSPECTOR} [data-testid="add-role"]`, 'helper'); await page.click(`${INSPECTOR} [data-testid="add-role-go"]`); await ed.wait(300)
  const rc = await ed.conv(R)
  const ch0 = rc.nodes[0].uid
  await ed.pick(ch0); await page.keyboard.press('Delete'); await ed.wait(300)
  await ed.clickEmpty()
  const rl = await ed.palette('line')
  await writeLine(ed, rl, 'Any time. Mind the step.', 'helper')
  await addAfter(ed, rl, 'end')
  await ed.clickEmpty()
  await ed.show([rl], { zoom: 1 })
  const m = await page.locator('[data-entry="start"]').boundingBox().catch(() => null)
  if (!m || (await ed.conv(R)).entries.start !== rl) {
    // the entry pointed at the deleted Choice: point it at the Line from the inspector
    const p = page.locator(`${INSPECTOR} [data-testid="entry-start"] input, ${INSPECTOR} [data-testid="entry-start"] button:has-text("node")`).first()
    await p.click(); await ed.wait(120); await page.keyboard.type('Any time'); await page.keyboard.press('Enter'); await ed.wait(300)
  }
  await shot('role', {
    crop: `${INSPECTOR} [data-testid="role-helper"]`, pad: 12, span: INSPECTOR,
    callouts: [{ target: `${INSPECTOR} [data-testid="role-helper"]`, label: 'A **role**, *helper*, of type **ref:Character**: a speaker slot the caller fills.' }],
  })
  // two menus that include the topic set
  const odile = await menu(ed, page, O, 'Odile’s questions', 'Something on your mind?')
  await shot('include', {
    crop: `${INSPECTOR} [data-testid^="include-"][data-testid$="-topic"] >> xpath=ancestor::*[contains(@data-testid,"option-")][1]`, pad: 8, span: INSPECTOR,
    callouts: [{ target: `${INSPECTOR} [data-testid^="include-"][data-testid$="-topic"]`, label: 'An **include** row: the options of *ferry/river_talk* join this menu.' }],
  }).catch(() => shot('include', { crop: `${INSPECTOR} [data-testid^="include-"][data-testid$="-topic"]`, pad: 30, span: INSPECTOR }))
  await ed.pickRow(odile.ch, odile.o1)
  await page.click('[data-testid="palette"] [data-type="call"]'); await ed.wait(300)
  await page.keyboard.type('thanks'); await page.keyboard.press('Enter'); await ed.wait(400)
  const call = (await ed.selected())[0]
  await ed.typeField('[data-testid="arg-helper"]', 'partner')
  await ed.blurInspector()
  await addAfter(ed, call, 'end')
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([], { zoom: 1 })
  await shot('menu', {
    crop: (await ed.conv(O)).nodes.map(n => ed.nodeEl(n.uid)), pad: 22, within: CANVAS,
    callouts: [
      { target: page.locator(`[data-item-id="${odile.ch}"] [class*="includeRow"]`), label: 'The include row on the canvas.' },
      { target: ed.nodeEl(call), label: 'A Call to *ferry/thanks* with `helper = partner`.' },
    ],
  })
  await ed.projectPanel(true)
  const pim = await menu(ed, page, P, 'Pim’s questions', 'Need something? I am busy.')
  await addAfter(ed, { uid: pim.ch, row: pim.o1 }, 'end')
  await ed.assertClean()
  // play: Odile, then Pim, keeping state
  await ed.open(O)
  await ed.openPlay()
  await page.selectOption(`${PLAY} select[aria-label="Partner"]`, 'odile').catch(() => {})
  await playStart(ed)
  await ed.advanceLines()
  await shot('played-menu', { crop: PROMPT, pad: 8 })
  await ed.playToEnd(['Is it deep?', 'Goodbye.'])
  await shot('played-odile', { crop: TRANSCRIPT, pad: 12 })
  await ed.open(P)
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).check()
  await page.selectOption(`${PLAY} select[aria-label="Partner"]`, 'pim')
  await playStart(ed)
  await ed.advanceLines()
  await shot('played-pim', { crop: PROMPT, pad: 8 })
  const s = await ed.step()
  if (!s.options.some(o => o.text === 'Is it deep?')) throw new Error('per-partner memory: Pim should still offer Is it deep?')
  await ed.playToEnd(['Goodbye.'])
}
