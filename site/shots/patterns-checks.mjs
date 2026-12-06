/*
 * site/shots/patterns-checks.mjs — Branching pattern 8, Checks: a skill
 * check with success and failure (the starter's d20 model), a remembered
 * result (retry: never) seen on a second run, then a four-outcome model
 * (critical / success / failure / fumble) declared and used by the same Check.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PROMPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, addVariable, playStart } from './lib/ferry.mjs'

export const meta = { page: 'patterns/checks' }
const A = 'ferry/current'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addVariable(ed, 'skill.rowing', 'int', 'game')
  await page.locator('[data-testid="var-mock"]').fill('4'); await page.keyboard.press('Tab'); await ed.wait(400)
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'The strong current')
  await writeLine(ed, l1, 'The current is strong here. Take an oar, would you?')
  const chk = await addAfter(ed, l1, 'check')
  await ed.typeField('[data-testid="field-input"]', 'skill.rowing')
  await ed.typeField('[data-testid="field-difficulty"]', '12')
  await ed.blurInspector()
  await shot('check-inspector', {
    crop: [`${INSPECTOR} [data-testid="field-model"]`, `${INSPECTOR} select:has(option[value="after_change"])`], pad: 12, span: INSPECTOR,
    callouts: [
      { target: `${INSPECTOR} [data-testid="field-model"]`, label: '**model**: how the check is resolved — here the starter’s **skill**: a d20 roll plus the input against the difficulty.' },
      { target: `${INSPECTOR} [data-testid="field-input"]`, label: '**input**: the skill, an expression.' },
      { target: `${INSPECTOR} [data-testid="field-difficulty"]`, label: '**difficulty**: what the roll plus input must reach.' },
      { target: `${INSPECTOR} select:has(option[value="after_change"])`, label: '**retry**: may it be rolled again later?' },
    ],
  })
  const ok = await lineAfter(ed, { uid: chk, outcome: 'success' }, 'Nicely pulled. You have done this before.')
  const e1 = await addAfter(ed, ok, 'end')
  const bad = await lineAfter(ed, { uid: chk, outcome: 'failure' }, 'Oof. Give it here, I will do it.')
  const e2 = await addAfter(ed, bad, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, chk, ok, bad, e1, e2], { zoom: 1 })
  await shot('finished-two', {
    crop: [l1, chk, ok, bad, e1, e2].map(u => ed.nodeEl(u)), pad: 22, within: CANVAS,
    callouts: [{ target: ed.nodeEl(chk), label: 'A **Check** with one output per outcome of its model: **success** and **failure**.' }],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).check()
  await ed.advanceLines()
  await shot('check-step', {
    crop: PROMPT, pad: 8,
    callouts: [
      { target: `${PROMPT} button:has-text("Accept")`, label: '**Accept** the outcome the roll proposes.' },
      { target: `${PROMPT} button:has-text("Force")`, label: '**Force** the other outcome, to test that branch.' },
    ],
  })
  await ed.playToEnd(['force:failure'])
  await playStart(ed)
  await ed.advanceLines()
  await shot('remembered', { crop: PROMPT, pad: 8 })
  const st = await ed.step()
  if (!st.remembered || st.outcome !== 'failure') throw new Error('the check was not remembered: ' + JSON.stringify(st))
  await ed.playToEnd(['accept'])
  // a four-outcome model
  await page.locator(`${PLAY} label:has-text("Keep state between runs") input`).uncheck()
  await ed.openDoc('tree-doc-checkModels')
  await page.click('[data-testid="add-check-model"]')
  await ed.dialog({ name: 'oar_crit' })
  const outcomes = page.locator('[data-testid="outcomes"]')
  await outcomes.locator('button:has-text("+ Outcome")').click(); await outcomes.locator('button:has-text("+ Outcome")').click(); await ed.wait(150)
  for (const [i, n] of ['critical', 'success', 'failure', 'fumble'].entries()) await page.locator(`[data-testid="outcome-${i}"]`).fill(n)
  await page.click('[data-testid="outcomes-apply"]'); await ed.wait(400)
  await page.selectOption('select[aria-label="pass"]', 'success'); await ed.wait(300)
  await page.selectOption('select[aria-label="fail"]', 'failure'); await ed.wait(300)
  await ed.typeField('[data-testid="model-auto-critical"]', 'roll == 20')
  await ed.typeField('[data-testid="model-auto-fumble"]', 'roll == 1')
  await page.locator('select[aria-label="pass"]').click({ position: { x: 1, y: 1 }, trial: true }).catch(() => {})
  await page.keyboard.press('Tab'); await ed.wait(400)
  await shot('model', {
    crop: ['[data-testid="model-roll"]', '[data-testid="model-auto-fumble"]'], pad: 16, span: '[data-testid="outcomes"] >> xpath=..',
    callouts: [
      { target: '[data-testid="outcomes"]', label: 'Four outcomes, in order.' },
      { target: 'select[aria-label="pass"]', label: '**pass** and **fail**: where **compare** leads when it is true or false. Required with more than two outcomes.' },
      { target: '[data-testid="model-auto-critical"]', label: '**auto**: tried first, in outcome order — a natural 20 is critical whatever the numbers…' },
      { target: '[data-testid="model-auto-fumble"]', label: '…and a natural 1 is a fumble.' },
    ],
  })
  await ed.canvasTab()
  await ed.pick(chk)
  await ed.pickFrom('field-model', 'oar_crit')
  const crit = await lineAfter(ed, { uid: chk, outcome: 'critical' }, 'Ha! You could row this boat alone.')
  const e3 = await addAfter(ed, crit, 'end')
  const fum = await lineAfter(ed, { uid: chk, outcome: 'fumble' }, 'The oar! Grab it before the river does!')
  const e4 = await addAfter(ed, fum, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([l1, chk, ok, bad, crit, fum, e1, e2, e3, e4], { zoom: 1 })
  await shot('finished-four', {
    crop: [l1, chk, ok, bad, crit, fum, e1, e2, e3, e4].map(u => ed.nodeEl(u)), pad: 22, within: CANVAS,
    callouts: [{ target: ed.nodeEl(chk), label: 'The same Check on the four-outcome model: four outputs. The **success** and **failure** wires stayed.' }],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await ed.playToEnd(['force:fumble'])
  await shot('played-fumble', { crop: TRANSCRIPT, pad: 12 })
}
