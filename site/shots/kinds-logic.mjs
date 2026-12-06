/*
 * site/shots/kinds-logic.mjs — Conversation kind: Logic. A decision graph
 * with no speech (a Select and two Ends with results), run from Playtest's
 * Tools tab, then called from a scene that branches on its result.
 */
import { CANVAS, INSPECTOR, STRIP, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, addVariable, addEnum, playStart, setState, dialogueTab } from './lib/ferry.mjs'

export const meta = { page: 'kinds/logic' }
const L = 'ferry/should_sail', S = 'ferry/at_the_jetty'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addEnum(ed, 'Weather', 'calm, fog, storm')
  await addVariable(ed, 'river.weather', 'Weather', 'game')
  await ed.canvasTab()
  await newConversation(ed, L, 'Should the ferry sail?', 'logic')
  let c = await ed.conv(L)
  let sel = c.nodes.find(n => n.type === 'select')?.uid
  if (!sel) { await ed.clickEmpty(); sel = await ed.palette('select') }
  await ed.pick(sel)
  await ed.typeField('[data-testid="case-0-when"]', 'river.weather == Weather.storm')
  await ed.blurInspector()
  const [c1, c2] = await rows(ed, L, sel)
  const wait = await addAfter(ed, { uid: sel, row: c1 }, 'end')
  await ed.typeField('[data-testid="field-result"]', 'wait'); await ed.blurInspector()
  const sail = await addAfter(ed, { uid: sel, row: c2 }, 'end')
  await ed.typeField('[data-testid="field-result"]', 'sail'); await ed.blurInspector()
  c = await ed.conv(L)
  if (c.entries.start !== sel) {
    // a new logic graph may start elsewhere; point start at the Select by dragging its marker
    const m = await page.locator('[data-entry="start"]').boundingBox(), t = await ed.nodeEl(sel).locator('header').boundingBox()
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2); await page.mouse.down()
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 12 }); await page.mouse.up(); await ed.wait(300)
    for (const n of (await ed.conv(L)).nodes) if (![sel, wait, sail].includes(n.uid)) { await ed.pick(n.uid); await page.keyboard.press('Delete'); await ed.wait(250) }
  }
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([sel, wait, sail], { zoom: 1.1, align: 'top' })
  await shot('finished', {
    crop: [ed.nodeEl(sel), ed.nodeEl(wait), ed.nodeEl(sail), STRIP], pad: 16, within: CANVAS,
    callouts: [
      { target: STRIP, label: '**LOGIC**: a decision graph, no speech.' },
      { target: ed.nodeEl(sel), label: 'A Select on the weather.' },
      { target: ed.nodeEl(wait), label: 'Each End returns a **result**: *wait* or *sail*.' },
    ],
  })
  // a scene that calls it
  const l1 = await newConversation(ed, S, 'At the jetty')
  await writeLine(ed, l1, 'Let me look at the water.')
  await ed.pick(l1)
  await page.click('[data-testid="palette"] [data-type="call"]'); await ed.wait(300)
  await page.keyboard.type('should_sail'); await page.keyboard.press('Enter'); await ed.wait(400)
  const call = (await ed.selected())[0]
  const s2 = await addAfter(ed, call, 'select')
  await ed.typeField('[data-testid="case-0-when"]', "result == 'sail'")
  await ed.blurInspector()
  const [d1, d2] = await rows(ed, S, s2)
  const go = await lineAfter(ed, { uid: s2, row: d1 }, 'Water is kind tonight. We go.')
  await addAfter(ed, go, 'end')
  const no = await lineAfter(ed, { uid: s2, row: d2 }, 'Not in this. We wait for morning.')
  await addAfter(ed, no, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([], { zoom: 1 })
  await shot('scene', {
    crop: (await ed.conv(S)).nodes.map(n => ed.nodeEl(n.uid)), pad: 20, within: CANVAS,
    callouts: [{ target: ed.nodeEl(call), label: 'The scene **calls** the logic graph and branches on its result.' }],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await setState(ed, 'river.weather', 'storm')
  await dialogueTab(ed)
  await ed.playToEnd([])
  await shot('played-storm', { crop: TRANSCRIPT, pad: 12 })
  // run it from Tools
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'Tools' }).click(); await ed.wait(200)
  await page.selectOption(`${PLAY} select[aria-label="Logic graph"]`, L)
  await page.locator(`${PLAY} button:has-text("Run")`).first().click(); await ed.wait(300)
  const ran = await page.evaluate(() => window.__arboretum.play.getState().controller?.tools.run)
  console.log('     run result:', ran?.result)
  await shot('tools-run', {
    crop: [`${PLAY} h4:has-text("Run a logic graph")`, page.locator(`${PLAY} h4:has-text("Run a logic graph") ~ *`).nth(1)], pad: 12, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Run") >> nth=0`, label: '**Run**: plays the graph to its End at once and shows its **result**, the path it took and any commands.' }],
  }).catch(e => console.log('     (tools shot)', e.message))
  if (!ran) throw new Error('Tools ▸ Run produced nothing (a run needs a running Playtest controller)')
  if (ran.result !== 'wait') throw new Error('expected wait (the run set a storm), got ' + ran.result)
  void c1; void INSPECTOR
}
