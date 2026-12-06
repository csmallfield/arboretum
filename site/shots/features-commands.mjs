/*
 * site/shots/features-commands.mjs — Feature: commands. Three commands
 * declared (non-blocking, blocking with typed arguments, and one run at the
 * end), used in a Do node, and played: Playtest logs each as a stub and
 * waits on the blocking one until Done.
 */
import { CANVAS, INSPECTOR, TRANSCRIPT, PROMPT, PLAY, rowOf, ferryProject, newConversation, writeLine, lineAfter, addAfter, addCommand, playStart } from './lib/ferry.mjs'

export const meta = { page: 'features/commands' }
const A = 'ferry/casting_off'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  await addCommand(ed, 'ring_bell')
  await addCommand(ed, 'fade_out', [['seconds', 'float']], true)
  await addCommand(ed, 'play_anim', [['actor', 'ref:Character'], ['clip', 'string']], true)
  await page.fill('[data-testid="command-doc"]', 'Play a one-shot animation and wait for it.'); await page.keyboard.press('Tab'); await ed.wait(400)
  await shot('command', {
    crop: [rowOf(page, '[data-testid="command-name"]'), rowOf(page, '[data-testid="command-doc"]')], pad: 16,
    callouts: [
      { target: '[data-testid="command-args"]', label: 'Its **arguments**, typed and in order: who, and which clip.' },
      { target: page.locator('[data-testid="command-blocking"]').locator('xpath=..'), label: '**blocking**: the dialogue waits until the game says it is done.' },
    ],
  })
  await ed.canvasTab()
  const l1 = await newConversation(ed, A, 'Casting off')
  await writeLine(ed, l1, 'Hold tight.')
  const doN = await addAfter(ed, l1, 'do')
  await page.click('[data-testid="do-actions-add-cmd"]'); await ed.wait(200)
  await ed.pickFrom('action-0-cmd', 'ring_bell')
  await page.click('[data-testid="do-actions-add-cmd"]'); await ed.wait(200)
  await ed.pickFrom('action-1-cmd', 'play_anim')
  await ed.typeField('[data-testid="action-1-arg-actor"]', 'odile')
  await ed.typeField('[data-testid="action-1-arg-clip"]', "'push_off'")
  await ed.blurInspector()
  await page.click('[data-testid="do-actions-add-cmd"]'); await ed.wait(200)
  await ed.pickFrom('action-2-cmd', 'fade_out')
  await ed.typeField('[data-testid="action-2-arg-seconds"]', '2.5')
  await ed.blurInspector()
  await page.locator('[data-testid="action-2-deferred"]').check(); await ed.wait(400)
  await shot('do-commands', {
    crop: [`${INSPECTOR} [data-testid="action-0"]`, `${INSPECTOR} [data-testid="action-2"]`], pad: 8,
    callouts: [
      { target: `${INSPECTOR} [data-testid="action-0"]`, label: '**ring_bell**: not blocking — the dialogue goes straight on.', inside: true },
      { target: `${INSPECTOR} [data-testid="action-1"]`, label: '**play_anim**: blocking, with its arguments as expressions (`odile`, `\'push_off\'`).', inside: true },
      { target: page.locator(`${INSPECTOR} [data-testid="action-2-deferred"]`).locator('xpath=..'), label: '**at end**: queued now, run when the dialogue closes — however it closes.' },
    ],
  })
  const l2 = await lineAfter(ed, doN, 'And we are off.')
  await addAfter(ed, l2, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([], { zoom: 1 })
  await shot('finished', {
    crop: (await ed.conv(A)).nodes.map(n => ed.nodeEl(n.uid)), pad: 20, within: CANVAS,
    callouts: [{ target: ed.nodeEl(doN), label: 'The Do node lists its commands; the deferred one is marked.' }],
  })
  await playStart(ed)
  await page.locator(`${PLAY} button:has-text("Continue")`).click(); await ed.wait(300)
  if ((await ed.step()).kind !== 'command') throw new Error('expected to wait on play_anim')
  await shot('waiting', {
    crop: PROMPT, pad: 8,
    callouts: [{ target: `${PROMPT} button:has-text("Done")`, label: 'The blocking **play_anim** holds the dialogue: the game would play the animation now. **Done** stands in for the game finishing it.' }],
  })
  await ed.playToEnd([])
  await shot('played', { crop: TRANSCRIPT, pad: 12 })
  const items = await ed.items()
  const cmds = items.filter(i => i.k === 'command').map(i => `${i.cmd}${i.deferred ? '(end)' : ''}`)
  if (cmds.join() !== 'ring_bell,play_anim,fade_out(end)') throw new Error('commands: ' + cmds.join())
}
