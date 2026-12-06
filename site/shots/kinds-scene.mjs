/*
 * site/shots/kinds-scene.mjs — Conversation kind: Scene. A scene that
 * declares its partner, speaks through `partner`, has a second entry, and a
 * dispatch block for Odile; a generic scene for anyone; Talk to… in
 * Playtest shows which won and why.
 */
import { CANVAS, INSPECTOR, STRIP, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows } from './lib/ferry.mjs'

export const meta = { page: 'kinds/scene' }
const A = 'ferry/greeting', G = 'ferry/anyone'

async function dispatch(ed, entity, priority) {
  await ed.clickEmpty()
  await ed.page.locator(`${INSPECTOR} button:has-text("+ dispatch block")`).click(); await ed.wait(300)
  if (entity) await ed.pickFrom('dispatch-entity', entity)
  if (priority !== undefined) {
    const p = ed.page.locator(`${INSPECTOR} input[placeholder="0"]`).last()
    await p.fill(String(priority)); await p.press('Tab'); await ed.wait(300)
  }
}

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  // the generic scene
  const g1 = await newConversation(ed, G, 'Anyone, greeting')
  await ed.clickEmpty()
  await page.selectOption('[data-testid="conv-partner"]', 'ref:Character'); await ed.wait(300)
  await writeLine(ed, g1, 'Hm? Can I help you?', 'partner')
  await addAfter(ed, g1, 'end')
  await dispatch(ed, null, undefined)
  // Odile's scene
  const l1 = await newConversation(ed, A, 'Odile’s greeting')
  await ed.clickEmpty()
  await page.selectOption('[data-testid="conv-partner"]', 'ref:Character'); await ed.wait(300)
  await writeLine(ed, l1, 'Evening. Crossing tonight?', 'partner')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1] = await rows(ed, A, ch)
  await ed.editText(ch, 'Yes, please.', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Not yet.'); await page.keyboard.press('Enter'); await ed.wait(250)
  const [, o2] = await rows(ed, A, ch)
  const yes = await lineAfter(ed, { uid: ch, row: o1 }, 'Then step aboard.', 'partner')
  await addAfter(ed, yes, 'end')
  await addAfter(ed, { uid: ch, row: o2 }, 'end')
  // a second entry
  await ed.clickEmpty()
  const back = await ed.palette('line')
  await writeLine(ed, back, 'Back again? The river missed you.', 'partner')
  await ed.clickEmpty()
  await ed.show([l1, ch, back], { zoom: 0.9 })
  await ed.wire(back, 'next', ch)
  await ed.clickEmpty()
  await page.fill(`${INSPECTOR} [data-testid="add-entry"]`, 'return_trip')
  await page.click(`${INSPECTOR} [data-testid="add-entry-go"]`); await ed.wait(300)
  const m = await page.locator('[data-entry="return_trip"]').boundingBox(), t = await ed.nodeEl(back).locator('header').boundingBox()
  await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2); await page.mouse.down()
  await page.mouse.move(m.x + 40, m.y + 30, { steps: 5 }); await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 12 }); await page.mouse.up(); await ed.wait(400)
  if ((await ed.conv(A)).entries.return_trip !== back) throw new Error('entry return_trip not moved')
  await dispatch(ed, 'odile', 10)
  await ed.assertClean()
  await shot('conversation-inspector', {
    crop: [`${INSPECTOR} [data-testid="conv-partner"]`, `${INSPECTOR} button:has-text("remove dispatch block")`], pad: 12, span: INSPECTOR,
    callouts: [
      { target: `${INSPECTOR} [data-testid="conv-partner"]`, label: '**partner**: the type of who the conversation is with. Required to use `partner`.' },
      { target: `${INSPECTOR} [data-testid="entry-return_trip"]`, label: 'A second **entry**, *return_trip*, pointing at its own Line.' },
      { target: `${INSPECTOR} [data-testid="dispatch-entity"]`, label: 'The **dispatch** block: offered when the game asks what Odile says…' },
      { target: page.locator(`${INSPECTOR} input[placeholder="0"]`).last(), label: '…with **priority** 10, so it beats generic greetings.' },
    ],
  })
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([], { zoom: 1, align: 'top' })
  const all = (await ed.conv(A)).nodes.map(n => n.uid)
  await shot('finished', {
    crop: [...all.map(u => ed.nodeEl(u)), '[data-entry="start"]', STRIP], pad: 18, within: CANVAS,
    callouts: [
      { target: STRIP, label: 'The conversation strip: **SCENE**, the partner type and the dispatch block at a glance.' },
      { target: '[data-entry="return_trip"]', label: 'The *return_trip* entry.' },
      { target: ed.nodeEl(l1), label: 'Lines spoken by **partner** — whoever the conversation is with.' },
    ],
  })
  await ed.projectPanel(true)
  await ed.openPlay()
  await page.selectOption(`${PLAY} select[aria-label="Talk to entity"]`, 'odile')
  await page.selectOption(`${PLAY} select[aria-label="Dispatch tag"]`, 'talk')
  await page.locator(`${PLAY} button:has-text("Talk")`).last().click(); await ed.wait(500)
  await shot('talk-to', {
    crop: [`${PLAY} select[aria-label="Talk to entity"]`, ...TRANSCRIPT], pad: 12, span: PLAY,
    callouts: [
      { target: `${PLAY} select[aria-label="Talk to entity"]`, label: '**Talk to** Odile with the dispatch tag **talk**: what the game asks when the player talks to her.' },
      { target: `${PLAY} [data-verdict="chosen"]`, label: 'The conversation that won, and why.' },
      { target: `${PLAY} [data-verdict]:not([data-verdict="chosen"])`, label: 'The one that lost: lower priority, less specific.' },
    ],
  })
  await ed.playToEnd(['Yes, please.'])
  await page.selectOption(`${PLAY} select[aria-label="Start point"]`, 'entry:return_trip'); await ed.wait(150)
  await page.locator(`${PLAY} button:has-text("▶ Play")`).first().click(); await ed.wait(400)
  await shot('entry-start', {
    crop: [`${PLAY} select[aria-label="Start point"]`, ...TRANSCRIPT], pad: 12, span: PLAY,
    callouts: [{ target: `${PLAY} select[aria-label="Start point"]`, label: 'Start the run at any **entry**.' }],
  })
  await ed.playToEnd(['Not yet.'])
}
