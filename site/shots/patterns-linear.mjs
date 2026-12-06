/*
 * site/shots/patterns-linear.mjs — Branching pattern 1, Linear: three
 * Lines in sequence and an End, built from the palette, then played.
 */
import { CANVAS, TRANSCRIPT, ferryProject, newConversation, writeLine, lineAfter, addAfter } from './lib/ferry.mjs'

export const meta = { page: 'patterns/linear' }
const A = 'ferry/boarding'

export default async function ({ ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Boarding the ferry')
  await ed.show([l1], { zoom: 1 })
  await shot('new-conversation', {
    crop: [ed.nodeEl(l1), '[data-entry="start"]'], pad: 50, within: CANVAS,
    callouts: [{ target: ed.nodeEl(l1), label: 'A new conversation starts with one empty **Line**, spoken by **pc** until you change it.' }],
  })
  await writeLine(ed, l1, 'Step aboard. Mind the gap between the boat and the jetty.')
  await ed.pick(l1)
  await shot('palette', {
    crop: '[data-testid="palette"]', pad: 12,
    callouts: [{ target: '[data-testid="palette"] [data-type="line"]', label: '**Line** in the palette. With a node selected, the new Line is wired after it.' }],
  })
  const l2 = await lineAfter(ed, l1, 'Sit on the left. The boat lists to starboard when it is full.')
  const l3 = await lineAfter(ed, l2, 'Hold the rail. We push off now.')
  const end = await addAfter(ed, l3, 'end')
  await ed.assertClean()
  await ed.clickEmpty()
  await ed.show([l1, l2, l3, end], { zoom: 0.9 })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(end), '[data-entry="start"]'], pad: 30, within: CANVAS,
    callouts: [
      { target: '[data-entry="start"]', label: 'The **start** entry: where the conversation begins.' },
      { target: ed.nodeEl(l2), label: 'Each Line has one output, its **next**.' },
      { target: ed.nodeEl(end), label: 'The **End**: every path must reach one.' },
    ],
  })
  await ed.openPlay()
  await ed.playToEnd([])
  await shot('played', {
    crop: TRANSCRIPT, pad: 14,
  })
}
