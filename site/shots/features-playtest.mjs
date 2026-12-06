/*
 * site/shots/features-playtest.mjs — Feature: Playtest and scenarios. Every
 * start point, step back, the State tab, a state saved as a scenario (a card
 * on the canvas), played from the card, and replay to the same point after
 * an edit.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PROMPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, addVariable, playStart, setState, dialogueTab } from './lib/ferry.mjs'

export const meta = { page: 'features/playtest' }
const A = 'ferry/tickets'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'coins', 'int', 'game', { access: 'read_write' })
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Tickets')
  await writeLine(ed, l1, 'Two coins to cross.')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1] = await rows(ed, A, ch)
  await ed.editText(ch, 'Here you are.', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('I will walk.'); await page.keyboard.press('Enter'); await ed.wait(200)
  const [, o2] = await rows(ed, A, ch)
  const paid = await lineAfter(ed, { uid: ch, row: o1 }, 'Climb in, then.')
  await addAfter(ed, paid, 'end')
  const walk = await lineAfter(ed, { uid: ch, row: o2 }, 'It is a long way round.')
  await addAfter(ed, walk, 'end')
  await ed.pick(ch)
  await ed.typeField('[data-testid="option-0-when"]', 'coins >= 2'); await ed.blurInspector()
  await page.selectOption('[data-testid="option-0-unavailable"]', 'lock'); await ed.wait(300)
  await ed.assertClean()
  // start points
  await ed.openPlay()
  await shot('start-bar', {
    crop: `${PLAY} [class*="startBar"]`, pad: 0, span: PLAY,
    callouts: [
      { target: `${PLAY} select[aria-label="Start point"]`, label: 'Start at an **entry** (or a scenario, once there is one).' },
      { target: `${PLAY} button:has-text("From node")`, label: '**From node**: start at the node selected on the canvas.' },
      { target: `${PLAY} select[aria-label="Talk to entity"]`, label: '**Talk to**: ask dispatch what an entity says, as the game does.' },
    ],
  })
  await playStart(ed)
  await ed.choose('I will walk.')
  await ed.advanceLines()
  await page.locator(`${PLAY} button:has-text("Step back")`).click(); await ed.wait(300)
  if ((await ed.step()).kind !== 'options') throw new Error('step back should return to the options')
  await shot('step-back', {
    crop: `${PLAY} [class*="controls"]`, pad: 4, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Step back")`, label: '**Step back**: back to the last decision, replayed with the same seed.' }],
  })
  // the State tab, then save as a scenario
  await setState(ed, 'coins', 5)
  await shot('state', {
    crop: [`${PLAY} h4:has-text("Dialogue-owned")`, `${PLAY} h4:has-text("Function results")`], pad: 8, span: PLAY,
    callouts: [{ target: `${PLAY} [aria-label="coins"]`, label: 'Game-owned values come from a **mock host**; set them here.' }],
  })
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'Tools' }).click(); await ed.wait(200)
  await page.fill(`${PLAY} [aria-label="Scenario title"]`, 'Five coins in the purse')
  await shot('save-scenario', {
    crop: [`${PLAY} h4:has-text("Save state as scenario")`, `${PLAY} button:has-text("Save as scenario")`], pad: 10, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Save as scenario")`, label: '**Save as scenario**: the run’s start point and current state, kept in the conversation’s layout file.' }],
  })
  await page.locator(`${PLAY} button:has-text("Save as scenario")`).click(); await ed.wait(600)
  const sc = (await ed.layout(A)).scenarios[0]
  await page.click(`${PLAY} [aria-label="Close Playtest"]`); await ed.wait(300)
  await ed.show([sc.uid, l1, ch], { zoom: 1 })
  await shot('scenario-card', {
    crop: [ed.nodeEl(sc.uid), ed.nodeEl(l1)], pad: 24, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(sc.uid), label: 'The **scenario** card, wired to where it starts.' },
      { target: `[data-item-id="${sc.uid}"] button[title="Play from this scenario"]`, label: '**▶**: play from this scenario.' },
    ],
  })
  await shot('scenario-inspector', {
    crop: `${INSPECTOR} [data-testid="scenario-inspector"]`, pad: 0,
    callouts: [{ target: `${INSPECTOR} [data-testid="scenario-var-coins"]`, label: 'Its state, edited with the same controls as the State tab.' }],
  }).catch(() => {})
  await page.click(`[data-item-id="${sc.uid}"] button[title="Play from this scenario"]`); await ed.wait(500)
  await ed.openPlay()
  await dialogueTab(ed)
  await ed.advanceLines()
  const s = await ed.step()
  if (s.options.find(o => o.text === 'Here you are.')?.locked) throw new Error('the scenario should have 5 coins')
  await ed.choose('Here you are.')
  // edit a line while the run is past it, then replay to the same point
  await ed.editText(paid, 'Climb in, then. Mind your head.')
  await ed.wait(300)
  await shot('stale', {
    crop: `${PLAY} [class*="staleRow"]`, pad: 6, span: PLAY,
    callouts: [{ target: '[data-testid="replay-same"]', side: 'bottom', label: '**Replay to the same point**: the same start, seed and choices, on the edited project.' }],
  })
  await page.click('[data-testid="replay-same"]'); await ed.wait(500)
  await shot('replayed', { crop: TRANSCRIPT, pad: 12 })
  const lines = (await ed.items()).filter(i => i.k === 'line').map(i => i.text)
  if (!lines.includes('Climb in, then. Mind your head.')) throw new Error('replay did not show the edit: ' + lines.join(' | '))
  await ed.playToEnd([])
}
