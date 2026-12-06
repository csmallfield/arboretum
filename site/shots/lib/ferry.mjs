/*
 * site/shots/lib/ferry.mjs — the tutorials' shared starting point and
 * small authoring steps, in the tutorials' own fiction (Lantern Ferry: Odile
 * the ferrywoman, a river crossing at night). Every step is the UI's.
 */

export const CANVAS = '[data-testid="canvas"]'
export const INSPECTOR = 'aside[aria-label="Inspector"]'
export const PLAY = 'aside[aria-label="Playtest"]'
export const TOOLBAR = 'header[class*="toolbar"]'

/** File ▸ New project (Lantern Ferry), Odile added in Entities, back to the canvas. */
export async function ferryProject(ed) {
  await ed.newProject('Lantern Ferry')
  await ed.addEntity('odile', 'Character', 'Odile')
  await ed.canvasTab()
}

/** A new conversation from the project tree's + ; returns the uid of its first (empty) Line. */
export async function newConversation(ed, address, title, kind = 'scene') {
  await ed.newConversation({ address, kind, title })
  const c = await ed.conv(address)
  return c.nodes[0]?.uid
}

/** Set a Line's speaker in the inspector and its text on the canvas. */
export async function writeLine(ed, uid, text, speaker = 'odile') {
  await ed.pick(uid)
  if (speaker) await ed.pickFrom('field-speaker', speaker)
  await ed.editText(uid, text)
}

/** Select `from` (a node, or { uid, row } / { uid, outcome }), add a node of `type` from the palette; returns its uid. */
export async function addAfter(ed, from, type) {
  if (typeof from === 'string') await ed.pick(from)
  else if (from.row) await ed.pickRow(from.uid, from.row)
  else if (from.outcome) await ed.pickOutcome(from.uid, from.outcome)
  return ed.palette(type)
}

export async function lineAfter(ed, from, text, speaker = 'odile') {
  const uid = await addAfter(ed, from, 'line')
  await writeLine(ed, uid, text, speaker)
  return uid
}

/** The uids of a Choice's options (or a Select's cases), in order. */
export async function rows(ed, address, uid) {
  const n = (await ed.conv(address)).nodes.find(x => x.uid === uid)
  return (n.options ?? n.cases ?? []).map(o => o.uid)
}

/** The transcript's content (first to last item), for tight Playtest crops. */
export const TRANSCRIPT = [`${PLAY} [class*="transcript"] > :first-child`, `${PLAY} [class*="transcript"] > :last-child`]
/** What the run waits for (options, Continue, a check). */
export const PROMPT = `${PLAY} [class*="prompt"]`

/** Variables document: + Variable (name, type, owner), then optional form fields (access, scope, default). */
export async function addVariable(ed, name, type, owner = 'dialogue', more = {}) {
  await ed.openDoc('tree-doc-variables')
  await ed.page.click('[data-testid="add-variable"]')
  await ed.dialog({ name, type, owner })
  await ed.wait(250)
  if (more.access) { await ed.page.selectOption('[data-testid="var-access"]', more.access); await ed.wait(350) }
  if (more.scope) { await ed.page.selectOption('[data-testid="var-scope"]', more.scope); await ed.wait(350) }
  if (more.default !== undefined) {
    const el = ed.page.locator('[data-testid="var-default"]')
    if ((await el.evaluate(e => e.tagName)) === 'SELECT') await el.selectOption(String(more.default))
    else if ((await el.evaluate(e => e.type)) === 'checkbox') { if (more.default) await el.check() }
    else { await el.fill(String(more.default)); await el.press('Tab') }
    await ed.wait(350)
  }
}

/** Playtest's State tab: set a variable by its label (a number/text input or a select), then back to Dialogue. */
export async function setState(ed, name, value) {
  const play = ed.play()
  await play.locator('button[role="tab"]', { hasText: 'State' }).click(); await ed.wait(200)
  const el = play.locator(`[aria-label="${name}"]`).first()
  const tag = await el.evaluate(e => e.tagName + (e.type ? ':' + e.type : ''))
  if (tag.startsWith('SELECT')) await el.selectOption(String(value))
  else if (tag === 'INPUT:checkbox') { if (value) await el.check(); else await el.uncheck() }
  else { await el.fill(String(value)); await el.press('Enter') }
  await ed.wait(250)
}
export async function dialogueTab(ed) { await ed.play().locator('button[role="tab"]', { hasText: 'Dialogue' }).click(); await ed.wait(200) }

/** Line variants from the inspector: [{ text, when? }]; the first is the Line's existing variant. */
export async function variants(ed, uid, list) {
  await ed.pick(uid)
  for (let i = 0; i < list.length; i++) {
    if (i > 0) { await ed.page.click('[data-testid="add-variant"]'); await ed.wait(250) }
    await ed.typeField(`[data-testid="variant-${i}-text"]`, list[i].text)
    if (list[i].when) await ed.typeField(`[data-testid="variant-${i}-when"]`, list[i].when)
    await ed.blurInspector()
  }
}
/** Play the open conversation from its start entry (Playtest's own ▶ Play). */
export async function playStart(ed) {
  await ed.openPlay()
  await ed.play().locator('button:has-text("▶ Play")').first().click(); await ed.wait(400)
}

/** Enums document: + Enum with its members. */
export async function addEnum(ed, name, members) {
  await ed.openDoc('tree-doc-enums')
  await ed.page.click('[data-testid="add-enum"]')
  await ed.dialog({ name, members })
  await ed.wait(250)
}

/** The conversation strip at the top of the canvas (kind, title, partner, dispatch, entries). */
export const STRIP = '[data-testid="canvas"] [class*="strip"]'

/** Commands document: + Command, its arguments ([name, type]…, applied), blocking or not. */
export async function addCommand(ed, name, args = [], blocking = false) {
  const page = ed.page
  await ed.openDoc('tree-doc-commands')
  await page.click('[data-testid="add-command"]')
  await ed.dialog({ name })
  if (args.length) {
    for (let i = 0; i < args.length; i++) await page.click('[data-testid="command-args-add"]')
    for (const [i, [n, t]] of args.entries()) { await page.fill(`[data-testid="command-args-${i}-name"]`, n); await page.selectOption(`[data-testid="command-args-${i}-type"]`, t) }
    await page.click('[data-testid="command-args-apply"]'); await ed.wait(300)
  }
  if (blocking) { await page.locator('[data-testid="command-blocking"]').check(); await ed.wait(400) }
}

/** The labelled row (label + field) a document field sits in, so crops keep the label. */
export const rowOf = (page, sel) => page.locator(sel).locator('xpath=ancestor::div[contains(@class,"row")][1]')

/** Functions document: + Function (name, returns), its arguments ([name, type]…), a mock expression. */
export async function addFunction(ed, name, returns, args = [], mock) {
  const page = ed.page
  await ed.openDoc('tree-doc-functions')
  await page.click('[data-testid="add-function"]')
  await ed.dialog({ name, returns })
  if (args.length) {
    for (let i = 0; i < args.length; i++) await page.click('[data-testid="function-args-add"]')
    for (const [i, [n, t]] of args.entries()) { await page.fill(`[data-testid="function-args-${i}-name"]`, n); await page.selectOption(`[data-testid="function-args-${i}-type"]`, t) }
    await page.click('[data-testid="function-args-apply"]'); await ed.wait(300)
  }
  if (mock) await ed.typeField('[data-testid="function-mock"]', mock)
}
