/*
 * site/shots/features-rules.mjs — Feature: rules. Two named expressions in
 * a rules file (one with a parameter), tried against the defaults in the
 * rules document, then used by a Line's gate and text and evaluated from
 * Playtest's Tools tab.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, addAfter, addVariable, addEnum, playStart, setState } from './lib/ferry.mjs'

export const meta = { page: 'features/rules' }
const A = 'ferry/fare_board'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addEnum(ed, 'Weather', 'calm, fog, storm')
  await addVariable(ed, 'river.weather', 'Weather', 'game')
  await addVariable(ed, 'ferry.trips', 'int', 'dialogue')
  // rule 1: no params
  await ed.openDoc('open-doc-rules')
  await page.click('[data-testid="add-rule"]')
  await ed.dialog({ name: 'ferry.safe', returns: 'bool', newFile: 'ferry' })
  await ed.typeField('[data-testid="rule-expr"]', 'river.weather != Weather.storm')
  await ed.blurInspector()
  // rule 2: a param
  await page.click('[data-testid="add-rule"]')
  await ed.dialog({ name: 'ferry.fare', returns: 'int' })
  await page.click('[data-testid="rule-params-add"]'); await ed.wait(150)
  await page.fill('[data-testid="rule-params-0-name"]', 'trips'); await page.selectOption('[data-testid="rule-params-0-type"]', 'int')
  await page.click('[data-testid="rule-params-apply"]'); await ed.wait(300)
  await ed.typeField('[data-testid="rule-expr"]', 'trips >= 5 ? 1 : 2')
  await page.locator('[data-testid="try-trips"]').fill('7'); await page.keyboard.press('Tab'); await ed.wait(200)
  await page.click('[data-testid="try-evaluate"]'); await ed.wait(300)
  const tr = await page.locator('[data-testid="try-result"]').innerText()
  if (!tr.includes('= 1')) throw new Error('try it: ' + tr)
  await shot('rule', {
    crop: [page.locator('[data-testid="rule-name"]').locator('xpath=ancestor::div[contains(@class,"row")][1]'), '[data-testid="try-it"]'], pad: 14,
    callouts: [
      { target: '[data-testid="rule-params"]', label: 'A typed **param**, *trips*: callers pass it, like a function argument.' },
      { target: '[data-testid="rule-expr"]', label: 'The expression, checked against **returns**.' },
      { target: '[data-testid="try-result"]', label: '**try it**: evaluated with *trips = 7* against the defaults (or the running Playtest).' },
    ],
  })
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'The fare board')
  await writeLine(ed, l1, 'That will be {ferry.fare(ferry.trips)} coins tonight.')
  await ed.pick(l1)
  await ed.typeField('[data-testid="field-when"]', 'ferry.safe()')
  await ed.blurInspector()
  await addAfter(ed, l1, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([], { zoom: 1.1 })
  await shot('used', {
    crop: (await ed.conv(A)).nodes.map(n => ed.nodeEl(n.uid)), pad: 20, within: CANVAS,
    callouts: [{ target: ed.nodeEl(l1), label: 'The rules called like functions: `ferry.safe()` gates the Line, `ferry.fare(ferry.trips)` fills its text.' }],
  })
  await playStart(ed)
  await ed.playToEnd([])
  await shot('played', { crop: TRANSCRIPT, pad: 12 })
  await setState(ed, 'river.weather', 'storm')
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'Tools' }).click(); await ed.wait(200)
  await page.selectOption(`${PLAY} select[aria-label="Rule"]`, 'ferry.safe')
  await page.locator(`${PLAY} button:has-text("Evaluate")`).click(); await ed.wait(300)
  const ev = await page.evaluate(() => window.__arboretum.play.getState().controller.tools.evaluate)
  if (!ev?.ok || ev.text !== 'false') throw new Error('evaluate: ' + JSON.stringify(ev))
  await shot('tools-evaluate', {
    crop: [`${PLAY} h4:has-text("Evaluate a rule")`, page.locator(`${PLAY} h4:has-text("Evaluate a rule") ~ *`).nth(1)], pad: 12, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Evaluate")`, label: '**Evaluate**: what the game’s own systems would get — `false` in the storm set on the State tab.' }],
  })
  void INSPECTOR
}
