/*
 * site/shots/patterns-reactive-lines.mjs — Branching pattern 6, Reactive
 * lines: variants in a pick mode (cycle), a {placeholder} with a plural, a
 * select on an enum, and a Line whose own do counts the crossings.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, addVariable, addEnum, variants, playStart, setState, dialogueTab } from './lib/ferry.mjs'

export const meta = { page: 'patterns/reactive-lines' }
const A = 'ferry/small_talk'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'ferry.crossings', 'int', 'dialogue')
  await addEnum(ed, 'Weather', 'calm, fog, storm')
  await addVariable(ed, 'river.weather', 'Weather', 'game')
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Small talk')
  await writeLine(ed, l1, 'x')
  await variants(ed, l1, [{ text: 'Quiet tonight.' }, { text: 'Listen to the oars.' }, { text: 'Nearly halfway now.' }])
  await page.selectOption('[data-testid="field-pick"]', 'cycle'); await ed.wait(300)
  await shot('pick', {
    crop: [`${INSPECTOR} [data-testid="field-speaker"]`, `${INSPECTOR} [data-testid="field-pick"]`], pad: 14, span: INSPECTOR,
    callouts: [{ target: `${INSPECTOR} [data-testid="field-pick"]`, label: '**pick: cycle** — each run says the next variant, then starts over.' }],
  })
  // a line that counts the crossing and says the count
  const l2 = await addAfter(ed, l1, 'line')
  await ed.pickFrom('field-speaker', 'odile')
  await page.click(`${INSPECTOR} [data-testid="node-actions-add-set"]`); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'ferry.crossings')
  await page.selectOption('[data-testid="action-0-op"]', '+='); await ed.wait(200)
  await ed.typeField('[data-testid="action-0-to"]', '1')
  await ed.blurInspector()
  const t = page.locator(`${INSPECTOR} [data-testid="variant-0-text"] textarea`).first()
  await t.click()
  await page.keyboard.type('That makes ')
  await page.click(`${INSPECTOR} [data-testid="variant-0-text"] [data-testid="insert-placeholder"]`); await ed.wait(200)
  await shot('insert-menu', {
    crop: [`${INSPECTOR} [data-testid="variant-0-text"]`, `${INSPECTOR} [role="menu"]`], pad: 10,
    callouts: [{ target: `${INSPECTOR} [data-testid="insert-plural"]`, label: '**Plural**: inserts `{n, plural, one {# thing} other {# things}}` with `n` selected.' }],
  })
  await page.click(`${INSPECTOR} [data-testid="insert-plural"]`); await ed.wait(150)
  await page.keyboard.press('Control+A')
  await page.keyboard.type('That makes {ferry.crossings, plural, one {# crossing} other {# crossings}} with me.')
  await ed.wait(300)
  await shot('plural', {
    crop: `${INSPECTOR} [data-testid="variant-0"]`, pad: 8,
    callouts: [{ target: `${INSPECTOR} [data-testid="variant-0-text"]`, label: 'The text with its plural. Below it, a preview with the variable at its default.' }],
  }).catch(() => {})
  await ed.blurInspector()
  const l3 = await lineAfter(ed, l2, 'The river is {river.weather, select, calm {glass tonight} fog {hiding its banks} other {in a temper}}.')
  const end = await addAfter(ed, l3, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, l2, l3, end], { zoom: 1 })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(l2), ed.nodeEl(end)], pad: 26, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(l1), label: 'Three variants, **cycle**: the canvas shows the first and how many more.' },
      { target: ed.nodeEl(l2), label: 'A `{…}` placeholder with a plural, and a **do** that counts the crossing.' },
      { target: ed.nodeEl(l3), label: 'A **select** on the weather enum.' },
    ],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).check(); await ed.wait(150)
  await ed.playToEnd([])
  await shot('played-1', { crop: TRANSCRIPT, pad: 12 })
  await playStart(ed)
  await setState(ed, 'river.weather', 'fog')
  await dialogueTab(ed)
  await ed.playToEnd([])
  await shot('played-2', { crop: TRANSCRIPT, pad: 12 })
  const lines = (await ed.items()).filter(i => i.k === 'line').map(i => i.text)
  if (!lines.includes('Listen to the oars.') || !lines.some(l => l.includes('2 crossings')) || !lines.some(l => l.includes('hiding its banks'))) throw new Error('second run: ' + lines.join(' | '))
}
