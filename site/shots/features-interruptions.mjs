/*
 * site/shots/features-interruptions.mjs — Feature: interruptions. A story
 * with interrupt: suspend and an on_resume entry, interrupted and resumed
 * in Playtest; then interrupt: never, which disables the button.
 */
import { CANVAS, INSPECTOR, STRIP, TRANSCRIPT, PROMPT, PLAY, ferryProject, newConversation, writeLine, lineAfter, addAfter, playStart } from './lib/ferry.mjs'

export const meta = { page: 'features/interruptions' }
const A = 'ferry/flood_story'
const POLICY = `${INSPECTOR} select:has(option[value="suspend"])`

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'The flood story')
  await writeLine(ed, l1, 'Did I ever tell you about the great flood?')
  const l2 = await lineAfter(ed, l1, 'The water came up to the lantern hook. The lantern hook!')
  const l3 = await lineAfter(ed, l2, 'And I rowed the miller’s goat across. Twice.')
  await addAfter(ed, l3, 'end')
  await ed.clickEmpty()
  const r1 = await ed.palette('line')
  await writeLine(ed, r1, 'Now, where was I? Ah, yes.')
  await addAfter(ed, r1, 'end')
  await ed.clickEmpty()
  await page.fill(`${INSPECTOR} [data-testid="add-entry"]`, 'where_were_we'); await page.click(`${INSPECTOR} [data-testid="add-entry-go"]`); await ed.wait(300)
  const p = page.locator(`${INSPECTOR} [data-testid="entry-where_were_we"] :text("→ node")`)
  await p.click(); await ed.wait(150); await page.keyboard.type('where was I'); await page.keyboard.press('Enter'); await ed.wait(300)
  if ((await ed.conv(A)).entries.where_were_we !== r1) throw new Error('entry not pointed at the resume line')
  await page.selectOption(POLICY, 'suspend'); await ed.wait(300)
  await page.selectOption(`${INSPECTOR} select:has(option[value="where_were_we"])`, 'where_were_we'); await ed.wait(300)
  await ed.assertClean()
  await shot('policy', {
    crop: [POLICY, `${INSPECTOR} select:has(option[value="where_were_we"])`], pad: 10, span: INSPECTOR,
    callouts: [
      { target: POLICY, label: '**interrupt: suspend** — an interruption parks this conversation instead of ending it.' },
      { target: `${INSPECTOR} select:has(option[value="where_were_we"]) >> nth=-1`, label: '**on resume**: an entry played when it comes back.' },
    ],
  })
  await ed.clickEmpty()
  await ed.projectPanel(false)
  await ed.show([], { zoom: 1, align: 'top' })
  await shot('finished', {
    crop: [...(await ed.conv(A)).nodes.map(n => ed.nodeEl(n.uid)), STRIP], pad: 14, within: CANVAS,
    callouts: [
      { target: STRIP, label: 'The strip shows the policy: **INTERRUPT suspend · on resume where_were_we**.' },
      { target: '[data-entry="where_were_we"]', label: 'The *where_were_we* entry, not wired from the story: it is reached only on resume.' },
    ],
  })
  await ed.projectPanel(true)
  await playStart(ed)
  await ed.play().locator('button:has-text("Continue")').click(); await ed.wait(200)
  await shot('interrupt-button', {
    crop: `${PLAY} [class*="controls"]`, pad: 4, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Interrupt")`, label: '**⏸ Interrupt (suspend)**: what the game does when a raid, a fight or a cut-scene cuts in.' }],
  })
  await ed.play().locator('button:has-text("Interrupt")').click(); await ed.wait(300)
  if ((await ed.step()).kind !== 'suspended') throw new Error('not suspended')
  await shot('suspended', { crop: TRANSCRIPT, pad: 10 })
  await page.locator(`${PROMPT} button:has-text("Resume")`).click(); await ed.wait(300)
  await ed.playToEnd([])
  await shot('resumed', { crop: TRANSCRIPT, pad: 12 })
  const lines = (await ed.items()).filter(i => i.k === 'line').map(i => i.text)
  if (!lines.includes('Now, where was I? Ah, yes.') || lines.at(-1) !== 'And I rowed the miller’s goat across. Twice.') throw new Error('resume: ' + lines.join(' | '))
  // never
  await ed.clickEmpty()
  await page.selectOption(POLICY, 'never'); await ed.wait(300)
  await page.locator(`${INSPECTOR} select:has(option[value="where_were_we"])`).last().selectOption('').catch(() => {})
  await ed.wait(300)
  await playStart(ed)
  await shot('never', {
    crop: `${PLAY} [class*="controls"]`, pad: 4, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Interrupt")`, label: '**never**: the button is disabled; the game’s interrupt() is refused and the scene goes on.' }],
  })
  await ed.assertNoErrors()
  await ed.playToEnd([])
}
