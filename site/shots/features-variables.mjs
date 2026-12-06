/*
 * site/shots/features-variables.mjs — Feature: variables and conditions.
 * A save-scope and a run-scope dialogue variable, an ordered enum, a
 * per-entity variable with one entity's override, the expression field's
 * completions and a type error, then a Line that reads and changes Odile's
 * trust, played twice keeping state.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, addAfter, addVariable, addEnum, variants, playStart } from './lib/ferry.mjs'
import { rowOf } from './lib/ferry.mjs'

export const meta = { page: 'features/variables' }
const A = 'ferry/trust'
const DOC = '[data-testid^="doc-"], main [class*="doc" i]'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'ferry.trips', 'int', 'dialogue')
  await addVariable(ed, 'talk.asked_twice', 'bool', 'dialogue', { scope: 'run' })
  await shot('variable-form', {
    crop: [rowOf(page, '[data-testid="var-name"]'), rowOf(page, '[data-testid="var-doc"]')], pad: 16,
    callouts: [
      { target: '[data-testid="var-owner"]', label: '**owner: dialogue** — the dialogue keeps the value and saves it.' },
      { target: '[data-testid="var-scope"]', label: '**scope: run** — reset when a dialogue starts and when it ends.' },
      { target: '[data-testid="var-default"]', label: '**default**: the value before anything sets it.' },
    ],
  })
  await addEnum(ed, 'Mood', 'cold, wary, warm')
  await page.locator('[data-testid="enum-ordered"]').check(); await ed.wait(300)
  await shot('enum', {
    crop: ['[data-testid="enum-name"]', '[data-testid="add-member"]'], pad: 20,
    callouts: [{ target: page.locator('[data-testid="enum-ordered"]').locator('xpath=..'), label: '**ordered**: `<` and `>` compare members by their order (cold < wary < warm).' }],
  })
  // a per-entity variable on Character, and Odile's own starting value
  await ed.openDoc('tree-doc-types')
  await page.locator('[data-doc-item="Character"]').click(); await ed.wait(250)
  await page.click('[data-testid="add-entity-variable"]')
  await ed.dialog({ name: 'mood', type: 'Mood', owner: 'dialogue' })
  await ed.wait(300)
  await shot('entity-variable', {
    crop: '[data-testid="entity-var-mood"]', pad: 16,
    callouts: [{ target: '[data-testid="entity-var-mood"]', label: 'A **per-entity variable** on Character: every character has its own *mood*, read as `odile.mood` or `partner.mood`.', inside: true }],
  })
  await ed.openDoc('open-doc-entities')
  await page.click('[data-testid="type-tab-Character"]').catch(() => {}); await ed.wait(200)
  const cell = page.locator('[data-testid="cell-odile-mood"]')
  if ((await cell.evaluate(e => e.tagName)) === 'SELECT') await cell.selectOption('wary'); else { await cell.fill('wary'); await cell.press('Tab') }
  await ed.wait(400)
  await shot('override', {
    crop: '[data-testid="entity-table"]', pad: 8,
    callouts: [{ target: '[data-testid="cell-odile-mood"]', label: 'Odile starts **wary**; the others start at the type’s default.' }],
  })
  await ed.canvasTab()
  // a conversation that reads and changes it
  const l1 = await newConversation(ed, A, 'Trust on the water')
  await writeLine(ed, l1, 'x')
  await ed.pick(l1)
  await ed.typeField('[data-testid="variant-0-when"]', 'odile.')
  await shot('completion', {
    crop: [`${INSPECTOR} [data-testid="variant-0-when"]`, '[data-testid="completions"]'], pad: 10,
    callouts: [{ target: '[data-testid="completions"]', label: 'Completions as you type: after `odile.`, her fields and per-entity variables.', inside: true }],
  })
  await page.keyboard.press('Control+A'); await page.keyboard.type("odile.mood == 'warm'"); await ed.wait(500)
  await shot('type-error', {
    crop: `${INSPECTOR} [data-testid="variant-0"]`, pad: 8,
    callouts: [{ target: `${INSPECTOR} [data-testid="variant-0-when"]`, label: 'A type error, caught as you type: an enum compared with a string. Write `Mood.warm`.' }],
  })
  await page.keyboard.press('Control+A'); await page.keyboard.type('odile.mood >= Mood.warm'); await ed.wait(300)
  await ed.blurInspector()
  await variants(ed, l1, [{ text: 'You again. Sit by me, it is warmer.', when: 'odile.mood >= Mood.warm' }, { text: 'Sit where you like.' }])
  await ed.pick(l1)
  await page.click(`${INSPECTOR} [data-testid="node-actions-add-set"]`); await ed.wait(200)
  await ed.pickFrom('action-0-target', 'odile.mood')
  await ed.typeField('[data-testid="action-0-to"]', 'Mood.warm')
  await ed.blurInspector()
  await addAfter(ed, l1, 'end')
  await ed.assertClean()
  await playStart(ed)
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).check()
  await ed.playToEnd([])
  await playStart(ed)
  await ed.playToEnd([])
  const lines = (await ed.items()).filter(i => i.k === 'line').map(i => i.text)
  if (!lines[0]?.startsWith('You again')) throw new Error('second run: ' + lines.join(' | '))
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'State' }).click(); await ed.wait(200)
  await shot('state', {
    crop: [`${PLAY} h4:has-text("Dialogue-owned")`, `${PLAY} h4:has-text("Game-owned")`], pad: 10, span: PLAY,
    callouts: [{ target: `${PLAY} [aria-label="odile.mood"]`, label: '`odile.mood`, changed by the Line’s **do** — and editable here for the next run.' }],
  })
  void CANVAS; void TRANSCRIPT; void DOC
}
