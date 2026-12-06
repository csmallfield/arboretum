/*
 * site/shots/quickstart.mjs — the QuickStart, performed: the screen tour on
 * the example that opens first, File ▸ New project, a first conversation
 * written on the canvas (two lines, a choice with two options, two
 * endings), a deliberate mistake fixed with a quick fix, both branches
 * played, and the project saved into a folder.
 */

export const meta = { page: 'quickstart', width: 1440, height: 900 }

const TOOLBAR = 'header[class*="toolbar"]'
const CANVAS = '[data-testid="canvas"]'

export default async function ({ page, ed, shot }) {
  const { wait } = ed
  // ── 1. the screen tour ──
  await shot('tour', {
    pad: 0, crop: { x: 0, y: 0, width: 1440, height: 900 },
    callouts: [
      { target: `${TOOLBAR} > div[class*="center"]`, label: 'The **toolbar**: back and forward, undo and redo, zoom, frame all, auto-layout, return wires, minimap, theme.' },
      { target: 'aside[aria-label="Project"]', label: 'The **project tree**: conversations by folder, then entities, the schema and the rules.' },
      { target: '[data-testid="palette"]', label: 'The **node palette**: click a node type to add one.' },
      { target: { box: { x: 590, y: 300, width: 400, height: 380 } }, label: 'The **canvas**: the open conversation as a graph of nodes and wires.' },
      { target: 'aside[aria-label="Inspector"]', label: 'The **inspector**: every member of what is selected. Nothing is selected, so it shows the conversation.', inside: true },
      { target: '[data-testid="status-line"]', label: 'The **status line**: the file, its error and warning counts, undo and redo.' },
      { target: `${TOOLBAR} button:has-text("Problems")`, label: '**Problems**: opens the list of every problem in the project.' },
      { target: `${TOOLBAR} button:has-text("▶ Play")`, label: '**▶ Play**: opens Playtest, where the conversation runs with no game.' },
    ],
  })

  // the same window, light theme (the one light image on the site)
  await page.click('[aria-label="Toggle theme"]'); await wait(400)
  await shot('tour-light', {
    pad: 0, crop: { x: 0, y: 0, width: 1440, height: 900 },
    callouts: [{ target: '[aria-label="Toggle theme"]', label: 'The **theme** button switches between dark and light.' }],
  })
  await page.click('[aria-label="Toggle theme"]'); await wait(400)

  // ── 2. a new project ──
  await page.click('text=File ▾'); await wait(250)
  await shot('file-menu', { crop: '[role="menu"]', pad: 10, callouts: [{ target: 'text=New project…', label: '**New project…**' }] })
  await page.locator('text=New project…').last().click(); await wait(300)
  await page.fill('[data-testid="dialog-name"]', 'Lantern Ferry')
  await shot('new-project', {
    crop: '[role="dialog"]', pad: 8,
    callouts: [
      { target: '[data-testid="dialog-name"]', label: 'The project’s **name**.' },
      { target: '[data-testid="dialog-template"]', label: '**start from**: leave it on **Empty**.' },
      { target: '[data-testid="dialog-where"]', label: '**where**: leave it on **In browser storage**. You save into a folder at the end.' },
      { target: '[data-testid="dialog-confirm"]', label: '**Create**.' },
    ],
  })
  await page.click('[data-testid="dialog-confirm"]'); await wait(700)
  let c = await ed.conv('start')
  const [line1, choice, end1] = c.nodes.map(n => n.uid)
  await ed.show([line1, choice, end1], { zoom: 1 })
  await shot('starter', {
    crop: [ed.nodeEl(line1), ed.nodeEl(end1), '[data-entry="start"]'], pad: 40, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(line1), label: 'A **Line**: the Stranger says one sentence.' },
      { target: ed.nodeEl(choice), label: 'A **Choice**: the player picks one of two options.' },
      { target: ed.nodeEl(end1), label: 'An **End**: the conversation is over.' },
      { target: '[data-entry="start"]', label: 'The **start** marker: where the conversation begins.' },
    ],
  })

  // ── 3. write the first line in place ──
  await page.locator(`[data-item-id="${line1}"] [class*="variant"]`).first().dblclick()
  await page.waitForSelector('[data-testid="in-place"] textarea')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('Evening. The ferry leaves when the lantern is lit.')
  await shot('edit-in-place', {
    crop: [ed.nodeEl(line1), '[data-testid="in-place"]'], pad: 24,
    callouts: [{ target: '[data-testid="in-place"]', label: 'The text editor that opens on a double-click. **Enter** keeps the text; **Esc** cancels.' }],
  })
  await page.keyboard.press('Enter'); await wait(250)

  // ── 4. a second line, inserted on the wire ──
  await ed.clickWire(line1, 'next')
  await shot('wire-selected', {
    crop: 'aside[aria-label="Inspector"] [data-testid="wire-inspector"]', pad: 14,
    callouts: [{ target: '[data-testid="wire-insert-line"]', side: 'top', label: '**Line** under **Insert a node here**: a new Line goes between the two nodes, wired to both.' }],
  })
  await page.click('[data-testid="wire-insert-line"]'); await wait(400)
  const line2 = (await ed.selected())[0]
  await ed.pickFrom('field-speaker', 'stranger')
  await shot('speaker', {
    crop: ['aside[aria-label="Inspector"] [data-testid="field-speaker"]', 'aside[aria-label="Inspector"] [data-testid="variant-0-text"]'], pad: 14, span: 'aside[aria-label="Inspector"]',
    callouts: [{ target: 'aside[aria-label="Inspector"] [data-testid="field-speaker"]', label: '**speaker**: who says the line. Type to filter, **Enter** to pick.' }],
  })
  await ed.editText(line2, 'Two coins to cross. Are you coming?')

  // ── 5. the options ──
  c = await ed.conv('start')
  const opts = c.nodes.find(n => n.uid === choice).options
  await ed.ensureVisible(choice)
  await ed.rowEl(choice, opts[0].uid).dblclick()
  await page.waitForSelector('[data-testid="in-place"] textarea')
  await page.keyboard.press('Control+A'); await page.keyboard.type('Here are my coins.')
  await page.keyboard.press('Tab'); await wait(200)
  await page.keyboard.press('Control+A'); await page.keyboard.type('Not tonight.')
  await shot('options-tab', {
    crop: [ed.nodeEl(choice), '[data-testid="in-place"]'], pad: 24,
    keys: [{ keys: ['Tab'], label: 'moves to the next option' }],
    callouts: [{ target: '[data-testid="in-place"]', label: 'Editing the second option after pressing **Tab** in the first.' }],
  })
  await page.keyboard.press('Enter'); await wait(250)
  if (await page.locator('[data-testid="in-place"]').count()) { await page.keyboard.press('Escape'); await wait(150) }

  // ── 6. a line after "Not tonight." — and a mistake ──
  await ed.pickRow(choice, opts[1].uid)
  const line3 = await ed.palette('line')
  await ed.pickFrom('field-speaker', 'stranger')
  await ed.editText(line3, 'Suit yourself. The river keeps its own hours.')
  await ed.show([line1, line2, choice, end1, line3], { zoom: 0.8 })
  await ed.clickEmpty()
  await ed.settle()
  await shot('mistake', {
    crop: [ed.nodeEl(choice), ed.nodeEl(line3), ed.nodeEl(end1)], pad: 40, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(line3), label: 'The new Line, wired from **Not tonight.** No wire leaves it.' },
      { target: `[data-item-id="${line3}"] header [data-severity]`, label: 'Its problem badge: one error.' },
    ],
  })
  await shot('status-error', {
    crop: '[data-testid="status-line"]', pad: 4,
    callouts: [{ target: '[data-testid="status-line"] >> text=/1 error/', label: 'The status line counts **1 error**.' }],
  })

  // ── 7. play is refused while there is an error; fix it from Problems ──
  await ed.openPlay()
  await shot('play-blocked', {
    crop: 'aside[aria-label="Playtest"] [class*="blocked"]', pad: 10,
    callouts: [{ target: 'aside[aria-label="Playtest"] [class*="blocked"] button >> nth=0', label: 'Playtest names the error that stops it: `flow.missing_next`, a node with no next.' }],
  })
  await page.click(`${TOOLBAR} button:has-text("Problems")`); await wait(300)
  await shot('problems', {
    crop: 'section[aria-label="Problems"]', pad: 4,
    callouts: [
      { target: 'section[aria-label="Problems"] [data-testid="problem-fix"]', label: '**End here**: the quick fix. It adds an End and wires the Line to it.' },
    ],
  })
  await page.click('section[aria-label="Problems"] [data-testid="problem-fix"]'); await wait(400)
  await page.click(`${TOOLBAR} button:has-text("Problems")`); await wait(200)
  await page.click('aside[aria-label="Playtest"] [aria-label="Close Playtest"]'); await wait(300)
  c = await ed.conv('start')
  const end2 = c.nodes.find(n => n.uid === c.nodes.find(x => x.uid === line3).next).uid
  await ed.assertClean()
  await ed.show([line1, line2, choice, end1, line3, end2], { zoom: 0.8 })
  await ed.clickEmpty()
  await shot('finished', {
    crop: [ed.nodeEl(line1), ed.nodeEl(end2), ed.nodeEl(end1)], pad: 40, within: CANVAS,
    callouts: [
      { target: ed.nodeEl(line2), label: 'The second Line, inserted on the wire.' },
      { target: ed.nodeEl(choice), label: 'The Choice with its two options.' },
      { target: ed.nodeEl(end1), label: 'The first ending.' },
      { target: ed.nodeEl(end2), label: 'The second ending, added by the quick fix.' },
    ],
  })

  // ── 8. play both branches ──
  await ed.openPlay()
  await page.locator('aside[aria-label="Playtest"] button:has-text("▶ Play")').first().click(); await wait(500)
  await ed.advanceLines()
  await shot('play-choice', {
    crop: 'aside[aria-label="Playtest"]', pad: 0,
    callouts: [
      { target: 'aside[aria-label="Playtest"] select[aria-label="Start point"]', label: 'Where the run starts: the **start** entry.' },
      { target: 'aside[aria-label="Playtest"] [class*="transcript"] >> nth=0', label: 'The transcript: each line as it is said.' },
      { target: 'aside[aria-label="Playtest"] ol[class*="options"]', label: 'The options. Click one, or press its number.' },
    ],
  })
  await ed.playToEnd(['Not tonight.'])
  await ed.playButton('↻ Restart')
  await ed.playToEnd(['Here are my coins.'])
  await shot('play-end', {
    crop: 'aside[aria-label="Playtest"]', pad: 0,
    callouts: [{ target: 'aside[aria-label="Playtest"] [class*="transcript"] >> nth=0', label: 'The second run: the other option, to the other End.' }],
  })

  // ── 9. save into a folder ──
  await ed.fakeFolderPicker('lantern-ferry')
  await page.keyboard.press('Control+s'); await wait(400)
  await shot('save-dialog', {
    crop: '[role="dialog"]', pad: 8,
    callouts: [{ target: '[data-testid="dialog-confirm"]', label: '**Choose folder…** opens your browser’s folder picker. Pick an empty folder.' }],
  })
  await page.click('[data-testid="dialog-confirm"]'); await wait(800)
  const files = await ed.folderListing('lantern-ferry')
  const want = ['dialogue/start.conv.json', 'dialogue/start.layout.json', 'entities/cast.entities.json', 'project.json', 'schema/core.schema.json']
  for (const f of want) if (!files.includes(f)) throw new Error('not saved: ' + f + ' — got ' + files.join(' '))
  await shot('saved', {
    crop: `${TOOLBAR} > div[class*="left"]`, pad: 6,
    callouts: [{ target: `${TOOLBAR} span[class*="saveState"]`, label: 'Saved: nothing is waiting to be written.' }],
  })
}
