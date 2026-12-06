/*
 * site/shots/reference-expressions.mjs — Reference: expressions and text.
 * Every example on the cheat sheet typed into the editor (a Line's when, a
 * set's value, a variant's text) and checked to produce no error; two
 * deliberate mistakes checked to produce the errors the page names.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, ferryProject, newConversation, writeLine, addAfter, addVariable, addEnum, addFunction, playStart } from './lib/ferry.mjs'

export const meta = { page: 'reference/expressions' }
const A = 'ferry/sheet'

export const CONDITIONS = [
  'ferry.has_token', 'not ferry.has_token', 'coins >= 2 and ferry.trips > 0', 'coins < 2 or ferry.has_token',
  'river.weather == Weather.fog', 'river.weather != Weather.storm', 'odile.mood >= Mood.warm', 'partner.mood == Mood.cold',
  "partner.name == 'Odile'", 'partner == odile', 'seen(l_PLACEHOLDER)', 'count(l_PLACEHOLDER) >= 2', 'random() < 0.25',
  'random(1, 6) == 6', 'has_item(\'lantern\')', '(coins + 1) * 2 > 5', 'coins % 2 == 0',
]
export const VALUES = ['coins - 2', 'ferry.trips + 1', 'coins >= 5 ? 1 : 2', '(coins + 7) / 2']
export const TEXTS = [
  'Evening, {pc.name}.', 'That is {coins} coins.', 'That makes {ferry.trips, plural, one {# crossing} other {# crossings}}.',
  '{ferry.trips, plural, =0 {Your first crossing!} other {Crossing number {ferry.trips}.}}',
  'The river is {river.weather, select, calm {calm} fog {foggy} other {wild}}.', 'Price: {coins * 2 - 1}.', 'A brace: \\{ and a hash: \\#.',
]

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'coins', 'int', 'game', { access: 'read_write' })
  await addVariable(ed, 'ferry.trips', 'int', 'dialogue')
  await addVariable(ed, 'ferry.has_token', 'bool', 'dialogue')
  await addEnum(ed, 'Weather', 'calm, fog, storm')
  await addVariable(ed, 'river.weather', 'Weather', 'game')
  await addEnum(ed, 'Mood', 'cold, wary, warm')
  await page.locator('[data-testid="enum-ordered"]').check(); await ed.wait(250)
  await ed.openDoc('tree-doc-types'); await page.locator('[data-doc-item="Character"]').click(); await ed.wait(200)
  await page.click('[data-testid="add-entity-variable"]'); await ed.dialog({ name: 'mood', type: 'Mood', owner: 'dialogue' })
  await addFunction(ed, 'has_item', 'bool', [['item', 'string']])
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Cheat sheet')
  await ed.clickEmpty()
  await page.selectOption('[data-testid="conv-partner"]', 'ref:Character'); await ed.wait(250)
  await writeLine(ed, l1, 'Evening.')
  const uid = (await ed.conv(A)).nodes[0].variants[0].uid
  await addAfter(ed, l1, 'end')
  await ed.pick(l1)
  const errs = async () => (await ed.diagnostics()).filter(d => d.severity === 'error' && d.file.includes('sheet'))
  const tryIn = async (sel, src) => {
    await ed.typeField(sel, src); await ed.blurInspector(); await ed.wait(150); await ed.settle()
    const e = await errs()
    return e
  }
  for (const c of CONDITIONS) { const e = await tryIn('[data-testid="variant-0-when"]', c.replace('PLACEHOLDER', uid.slice(2))); if (e.length) throw new Error(`condition ${c}: ${e.map(x => x.code + ' ' + x.message).join('; ')}`) }
  await ed.typeField('[data-testid="variant-0-when"]', ''); await ed.blurInspector()
  await page.click(`${INSPECTOR} [data-testid="node-actions-add-set"]`); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'coins')
  for (const v of VALUES) { const e = await tryIn('[data-testid="action-0-to"]', v); if (e.length) throw new Error(`value ${v}: ${e.map(x => x.message).join('; ')}`) }
  for (const t of TEXTS) { const e = await tryIn('[data-testid="variant-0-text"]', t); if (e.length) throw new Error(`text ${t}: ${e.map(x => x.message).join('; ')}`) }
  // two mistakes the page names
  const m1 = await tryIn('[data-testid="variant-0-when"]', "river.weather == 'fog'")
  if (!m1.some(d => d.code === 'type.mismatch')) throw new Error('expected type.mismatch, got ' + m1.map(d => d.code))
  await shot('mistake', {
    crop: `${INSPECTOR} [data-testid="variant-0"]`, pad: 8,
    callouts: [{ target: `${INSPECTOR} [data-testid="variant-0-when"]`, label: 'A string compared with an enum: **type.mismatch**, shown under the field as you type.' }],
  })
  const m2 = await tryIn('[data-testid="variant-0-when"]', 'coins && ferry.has_token')
  if (!m2.length) throw new Error('expected an error for &&')
  await ed.typeField('[data-testid="variant-0-when"]', ''); await ed.blurInspector()
  await ed.typeField('[data-testid="action-0-to"]', 'coins - 2'); await ed.blurInspector()
  await ed.typeField('[data-testid="variant-0-text"]', 'That makes {ferry.trips, plural, one {# crossing} other {# crossings}}.'); await ed.blurInspector()
  await shot('preview', {
    crop: `${INSPECTOR} [data-testid="variant-0"]`, pad: 8,
    callouts: [{ target: `${INSPECTOR} [data-testid="variant-0-text"]`, label: 'A text with a plural, and its preview with every name at its default.' }],
  })
  await ed.assertClean()
  await playStart(ed)
  await ed.playToEnd([])
  void CANVAS; void TRANSCRIPT
}
