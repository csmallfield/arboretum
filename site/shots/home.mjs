/*
 * site/shots/home.mjs — the home page's hero: the built-in example open,
 * Marta's greeting on the canvas and playing in Playtest; played to an End.
 */
export const meta = { page: 'home', width: 1600, height: 900 }
const PLAY = 'aside[aria-label="Playtest"]'

export default async function ({ page, ed, shot }) {
  await ed.assertClean()
  await page.click('header[class*="toolbar"] button:has-text("Problems")').catch(() => {})
  await page.click('header[class*="toolbar"] button:has-text("Problems")').catch(() => {})
  await ed.openPlay()
  await ed.advanceLines()
  await ed.projectPanel(false)
  const c = await ed.conv('inn/marta_greeting')
  const start = c.entries.start, choice = c.nodes.find(n => n.uid === c.nodes.find(x => x.uid === start).next)?.uid
  await ed.show([start, choice], { zoom: 0.95 })
  await shot('hero', {
    pad: 0, crop: { x: 0, y: 0, width: 1600, height: 900 },
    callouts: [
      { target: [ed.nodeEl(start), ed.nodeEl(choice)], label: 'A conversation as a graph: lines, choices, conditions and calls.' },
      { target: `${PLAY} [class*="transcript"]`, label: 'Playtest runs it right away, with no game.', inside: true },
      { target: `${PLAY} [class*="prompt"]`, label: 'The player’s options, as the game would offer them.', inside: true },
      { target: '[data-testid="status-line"] >> text=/errors?/', label: 'Every problem is caught as you type.' },
    ],
  })
  await ed.playToEnd(["I'll be on my way."])
}
