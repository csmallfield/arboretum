/*
 * site/shots/features-many-npcs.mjs — Feature: one conversation, many NPCs.
 * A generic greeting for any Character (partner, per-partner memory, a
 * dispatch block with no entity) and a specific one for Odile at a higher
 * priority; Talk to Pim and Odile shows which wins; a traveller generated at
 * run time is registered and talked to through the same generic greeting.
 */
import { CANVAS, INSPECTOR, STRIP, TRANSCRIPT, PROMPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows } from './lib/ferry.mjs'

export const meta = { page: 'features/many-npcs' }
const G = 'ferry/passenger', O = 'ferry/odile_hello'

async function dispatch(ed, entity, priority) {
  const page = ed.page
  await ed.clickEmpty()
  await page.locator(`${INSPECTOR} button:has-text("+ dispatch block")`).click(); await ed.wait(300)
  if (entity) await ed.pickFrom('dispatch-entity', entity)
  if (priority !== undefined) { const p = page.locator(`${INSPECTOR} input[placeholder="0"]`).last(); await p.fill(String(priority)); await p.press('Tab'); await ed.wait(300) }
}
async function talk(ed, who) {
  const page = ed.page
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'Dialogue' }).click(); await ed.wait(150)
  await page.selectOption(`${PLAY} select[aria-label="Talk to entity"]`, who)
  await page.locator(`${PLAY} button:has-text("Talk")`).last().click(); await ed.wait(400)
}

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await ed.addEntity('pim', 'Character', 'Pim')
  await ed.canvasTab()
  // the generic greeting
  const g1 = await newConversation(ed, G, 'Any passenger')
  await ed.clickEmpty()
  await page.selectOption('[data-testid="conv-partner"]', 'ref:Character'); await ed.wait(250)
  await page.selectOption(`${INSPECTOR} select:has(option[value="per_partner"])`, 'per_partner'); await ed.wait(250)
  await writeLine(ed, g1, '{partner.name}, at your service. Crossing?', 'partner')
  const ch = await addAfter(ed, g1, 'choice')
  const [o1] = await rows(ed, G, ch)
  await ed.editText(ch, 'Have we met?', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Not today.'); await page.keyboard.press('Enter'); await ed.wait(200)
  const [, o2] = await rows(ed, G, ch)
  await ed.pick(ch); await page.check('[data-testid="option-0-once"]'); await ed.wait(250)
  const met = await lineAfter(ed, { uid: ch, row: o1 }, 'Once, I think. You were wetter.', 'partner')
  await ed.clickEmpty(); await ed.show([ch, met], { zoom: 0.9 }); await ed.wire(met, 'next', ch)
  await addAfter(ed, { uid: ch, row: o2 }, 'end')
  await dispatch(ed, null)
  await ed.clickEmpty()
  await shot('generic-inspector', {
    crop: [`${INSPECTOR} [data-testid="conv-partner"]`, `${INSPECTOR} button:has-text("remove dispatch block")`], pad: 10, span: INSPECTOR,
    callouts: [
      { target: `${INSPECTOR} [data-testid="conv-partner"]`, label: '**partner: ref:Character** — whoever it is, `partner` is a Character.' },
      { target: `${INSPECTOR} select:has(option[value="per_partner"])`, label: '**memory: per_partner** — every *once* and *seen* is kept per character.' },
      { target: `${INSPECTOR} [data-testid="dispatch-entity"]`, label: 'Dispatch with no entity: a candidate for **any** Character, priority 0.' },
    ],
  })
  // Odile's own greeting, more specific and higher priority
  const h1 = await newConversation(ed, O, 'Odile says hello')
  await ed.clickEmpty()
  await page.selectOption('[data-testid="conv-partner"]', 'ref:Character'); await ed.wait(250)
  await writeLine(ed, h1, 'You know me. Odile. Get in.', 'partner')
  await addAfter(ed, h1, 'end')
  await dispatch(ed, 'odile', 10)
  await ed.assertClean()
  // Talk to Pim, then Odile
  await ed.openPlay()
  await talk(ed, 'pim')
  await shot('talk-pim', {
    crop: TRANSCRIPT, pad: 10,
    callouts: [{ target: `${PLAY} [data-verdict="chosen"]`, label: 'For Pim only the generic greeting matches; it plays with Pim as **partner**.' }],
  })
  await ed.playToEnd(['Have we met?', 'Not today.'])
  await talk(ed, 'odile')
  await shot('talk-odile', {
    crop: `${PLAY} [class*="dispatch"] >> nth=0`, pad: 8,
    callouts: [
      { target: `${PLAY} [data-verdict="chosen"]`, label: 'Odile’s own greeting wins: priority 10, and it names her.' },
      { target: `${PLAY} [data-verdict]:not([data-verdict="chosen"])`, label: 'The generic one matches but loses.' },
    ],
  })
  await ed.playToEnd([])
  // a traveller generated while the game runs
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).check()
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'State' }).click(); await ed.wait(200)
  await page.fill(`${PLAY} [aria-label="Runtime id (with a colon)"]`, 'gen:traveller_1')
  const nm = page.locator(`${PLAY} [aria-label="field name"]`); await nm.fill('Wren'); await nm.press('Enter'); await ed.wait(150)
  await shot('register', {
    crop: [`${PLAY} h4:has-text("Registered entities")`, `${PLAY} button:has-text("Register")`], pad: 10, span: PLAY,
    callouts: [
      { target: `${PLAY} [aria-label="Runtime id (with a colon)"]`, label: 'A runtime id has a colon: *gen:traveller_1*. Authored ids never do.' },
      { target: `${PLAY} button:has-text("Register")`, label: '**Register**: what a game does when it generates an NPC.' },
    ],
  })
  await page.locator(`${PLAY} button:has-text("Register")`).click(); await ed.wait(300)
  await talk(ed, 'gen:traveller_1')
  await ed.advanceLines()
  await shot('talk-wren', { crop: TRANSCRIPT, pad: 10 })
  await shot('wren-menu', { crop: PROMPT, pad: 8 })
  const s = await ed.step()
  if (!s.options?.some(o => o.text === 'Have we met?')) throw new Error('per-partner: Wren should still be offered Have we met?')
  await ed.playToEnd(['Not today.'])
  void CANVAS; void STRIP
}
