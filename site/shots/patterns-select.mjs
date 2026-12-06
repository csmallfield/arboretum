/*
 * site/shots/patterns-select.mjs — Branching pattern 7, Routing with Select:
 * an if / else-if / else on the weather (pick first), then a random Select
 * (weighted) for an omen, played with different weather and seeds.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, addVariable, addEnum, playStart, setState, dialogueTab } from './lib/ferry.mjs'

export const meta = { page: 'patterns/select' }
const A = 'ferry/sky'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addEnum(ed, 'Weather', 'calm, fog, storm')
  await addVariable(ed, 'river.weather', 'Weather', 'game')
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Reading the sky')
  await writeLine(ed, l1, 'Let me look at the sky.')
  const s1 = await addAfter(ed, l1, 'select')
  await ed.typeField('[data-testid="case-0-when"]', 'river.weather == Weather.storm')
  await ed.blurInspector()
  await page.click('[data-testid="add-case"]'); await ed.wait(250)
  await ed.typeField('[data-testid="case-1-when"]', 'river.weather == Weather.fog')
  await ed.blurInspector()
  await shot('cases', {
    crop: [`${INSPECTOR} [data-testid="field-select-pick"]`, `${INSPECTOR} [data-testid="case-2"]`], pad: 10,
    callouts: [
      { target: `${INSPECTOR} [data-testid="field-select-pick"]`, label: '**pick: first** — the first case whose **when** passes: if / else if / else.' },
      { target: `${INSPECTOR} [data-testid="case-0-when"]`, label: 'Case 1: a storm.' },
      { target: `${INSPECTOR} [data-testid="case-1-when"]`, label: 'Case 2: fog.' },
      { target: `${INSPECTOR} [data-testid="case-2"]`, label: 'Case 3 has no **when**: the default, the *else*.' },
    ],
  })
  const [c1, c2, c3] = await rows(ed, A, s1)
  const storm = await lineAfter(ed, { uid: s1, row: c1 }, 'We wait. Nobody crosses in this.')
  await addAfter(ed, storm, 'end')
  const fog = await lineAfter(ed, { uid: s1, row: c2 }, 'Fog. I will ring the bell as we go.')
  const clear = await lineAfter(ed, { uid: s1, row: c3 }, 'Clear enough. Climb in.')
  // a random omen after both
  const s2 = await addAfter(ed, clear, 'select')
  await page.selectOption('[data-testid="field-select-pick"]', 'random'); await ed.wait(300)
  await ed.typeField('[data-testid="case-0-when"]', 'true')
  await ed.blurInspector()
  await page.locator(`${INSPECTOR} [data-testid="case-1"] input[placeholder="1"]`).fill('3'); await page.keyboard.press('Tab'); await ed.wait(300)
  await shot('random', {
    crop: [`${INSPECTOR} [data-testid="field-select-pick"]`, `${INSPECTOR} [data-testid="case-1"]`], pad: 10,
    callouts: [
      { target: `${INSPECTOR} [data-testid="field-select-pick"]`, label: '**pick: random** — any passing case, at random.' },
      { target: `${INSPECTOR} [data-testid="case-1"] input[placeholder="1"]`, label: '**weight 3**: this case is three times as likely as a case of weight 1.' },
    ],
  })
  const [r1, r2] = await rows(ed, A, s2)
  const heron = await lineAfter(ed, { uid: s2, row: r1 }, 'A heron on the jetty. That is luck.')
  const crow = await lineAfter(ed, { uid: s2, row: r2 }, 'A crow. Well. Crows are always about.')
  const end = await addAfter(ed, heron, 'end')
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([fog, s2, crow, end], { zoom: 0.85 })
  await ed.wire(fog, 'next', s2)
  await ed.wire(crow, 'next', end)
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([], { zoom: 0.8 })
  const all = (await ed.conv(A)).nodes.map(n => n.uid)
  await shot('finished', {
    crop: all.map(u => ed.nodeEl(u)), pad: 22, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(s1), label: 'A **Select** on the weather: one output per case.' },
      { target: ed.nodeEl(s2), label: 'A **random** Select: which omen is seen.' },
    ],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await ed.playToEnd([])
  await shot('played-calm', { crop: TRANSCRIPT, pad: 12 })
  await page.locator(`${PLAY} [aria-label="Seed"]`).fill('100'); await ed.wait(100)
  await playStart(ed)
  await setState(ed, 'river.weather', 'fog')
  await dialogueTab(ed)
  await ed.playToEnd([])
  if (!(await ed.items()).some(i => i.k === 'line' && i.text.startsWith('A crow'))) throw new Error('the page says seed 100 shows the crow')
  await shot('played-fog', {
    crop: [...TRANSCRIPT, `${PLAY} [aria-label="Seed"]`], pad: 12,
    callouts: [{ target: `${PLAY} [aria-label="Seed"]`, label: 'The **seed** of the random generator: the same seed gives the same omen every run.' }],
  })
}
