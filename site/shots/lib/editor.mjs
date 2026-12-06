/*
 * site/shots/lib/editor.mjs — the editor driven the way a reader drives it.
 *
 * Every edit goes through the UI (clicks, typing, menus, drags), so a
 * tutorial script performs exactly the steps its page describes. The
 * project's state is only READ through window.__arboretum (uids, files,
 * diagnostics, the Playtest controller) to find elements and to assert.
 */

export function editor(page) {
  const wait = (ms = 250) => page.waitForTimeout(ms)
  const doc = () => page.evaluate(() => window.__arboretum.project.getState().doc)
  void doc
  const ed = {
    page, wait,

    // ── reading state ──
    conv: address => page.evaluate(a => window.__arboretum.project.getState().doc.project.index.conversationByAddress.get(a)?.file ?? null, address),
    layout: address => page.evaluate(a => window.__arboretum.project.getState().doc.project.index.conversationByAddress.get(a)?.layout ?? null, address),
    node: async (address, pred) => (await ed.conv(address)).nodes.find(pred),
    selected: async () => (await page.evaluate(() => [...window.__arboretum.view.getState().selected])),
    address: () => page.evaluate(() => window.__arboretum.view.getState().address),
    diagnostics: (severity) => page.evaluate(s => window.__arboretum.project.getState().doc.diagnostics.filter(d => !s || d.severity === s).map(d => ({ code: d.code, severity: d.severity, file: d.file, path: d.path ?? '', message: d.message })), severity),
    files: () => page.evaluate(() => { const d = window.__arboretum.project.getState().doc; return d.paths() }),
    text: path => page.evaluate(p => window.__arboretum.project.getState().doc.textOf(p), path),
    settle: () => page.waitForFunction(() => !window.__arboretum.project.getState().checking, null, { timeout: 10000 }),

    // ── project ──
    async fileMenu(item) {
      await page.click('text=File ▾'); await wait(200)
      await page.locator('text=' + item).last().click(); await wait(300)
    },
    async dialog(fields, confirm = true) {
      for (const [k, v] of Object.entries(fields)) {
        const el = page.locator(`[data-testid="dialog-${k}"]`)
        if ((await el.evaluate(e => e.tagName)) === 'SELECT') await el.selectOption(v); else await el.fill(v)
      }
      if (confirm) { await page.click('[data-testid="dialog-confirm"]'); await wait(400) }
    },
    async newProject(name = 'Lantern Ferry') {
      await ed.fileMenu('New project…')
      await ed.dialog({ name, template: 'empty', where: 'memory' })
      await wait(500)
      await page.locator('[data-testid="toast"] button, [class*="toast"] button[aria-label]').first().click({ timeout: 500 }).catch(() => {})
    },
    async openDoc(testId) { await page.click(`[data-testid="${testId}"]`); await wait(350) },
    async canvasTab() { await page.click('[data-testid="tab-canvas"]'); await wait(300) },
    /** Entities ▸ Add entity, then its name in the table. */
    async addEntity(id, type, name) {
      await ed.openDoc('open-doc-entities')
      await page.click('[data-testid="add-entity"]')
      await ed.dialog({ id, type })
      await page.click(`[data-testid="type-tab-${type}"]`).catch(() => {}); await wait(150)
      if (name) { const c = page.locator(`[data-testid="cell-${id}-name"]`); await c.fill(name); await c.press('Tab'); await wait(300) }
    },
    async open(address) {
      await page.locator(`aside[aria-label="Project"] [data-conversation="${address}"]`).first().click(); await wait(450)
    },
    async newConversation({ address, kind = 'scene', title }) {
      await page.click('[data-testid="new-conversation"]'); await wait(200)
      await page.fill('[data-testid="dialog-address"]', address)
      if (kind) await page.selectOption('[data-testid="dialog-kind"]', kind)
      if (title) await page.fill('[data-testid="dialog-title"]', title)
      await page.click('[data-testid="dialog-go"]'); await wait(500)
    },

    // ── canvas ──
    /** Hide (or show again) the project tree with the toolbar's panel toggle: more room for the canvas. */
    async projectPanel(open) {
      const btn = page.locator('button[title="Toggle project panel"]')
      if ((await btn.getAttribute('aria-pressed')) !== String(open)) { await btn.click(); await wait(300) }
    },
    nodeEl: uid => page.locator(`[data-item-id="${uid}"]`),
    rowEl: (uid, row) => page.locator(`[data-item-id="${uid}"] [data-row="${row}"]`),
    /** An option's in-place editor stays open after Enter (Enter keeps, Esc closes): close it. */
    async closeInPlace() { if (await page.locator('[data-testid="in-place"]').count()) { await page.keyboard.press('Escape'); await wait(150) } },
    async pick(uid) { await ed.closeInPlace(); await ed.ensureVisible(uid); await page.locator(`[data-item-id="${uid}"] header`).click(); await wait(150) },
    async pickRow(uid, row) { await ed.closeInPlace(); await ed.ensureVisible(uid); await ed.rowEl(uid, row).first().click({ position: { x: 12, y: 8 } }); await wait(150) },
    async pickOutcome(uid, name) { await ed.closeInPlace(); await ed.ensureVisible(uid); await page.locator(`[data-item-id="${uid}"] [class*="outcome"] >> text=${name}`).first().click(); await wait(150) },
    async palette(type) {
      await page.click(`[data-testid="palette"] [data-type="${type}"]`); await wait(320)
      return (await ed.selected())[0]
    },
    async clearSelection() { await page.keyboard.press('Escape'); await wait(120) },
    async frame() { await ed.clickEmpty(); await page.keyboard.press('f'); await wait(350) },
    /** a click on empty canvas (clears the selection) */
    async clickEmpty() {
      const b = await page.locator('[data-testid="canvas"]').boundingBox()
      const pts = [[b.x + b.width - 30, b.y + b.height - 30], [b.x + 30, b.y + b.height - 30], [b.x + b.width - 30, b.y + 160]]
      for (const [x, y] of pts) {
        const free = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return !!el && !el.closest('[data-item-id],[data-testid="palette"],button,[class*="minimap" i]') }, [x, y])
        if (free) { await page.mouse.click(x, y); await wait(150); return }
      }
      await page.keyboard.press('Escape')
    },
    async zoom(level) {
      await page.evaluate(z => { const s = window.__arboretum.viewer.getState(); const vp = s.viewport; s.setViewport?.({ ...vp, zoom: z }) }, level)
      await wait(200)
    },
    /** Frame the open conversation, then zoom about the canvas centre to `level` with the toolbar's buttons. */
    async frameAt(level = 1) {
      await ed.frame()
      for (let i = 0; i < 12; i++) {
        const z = await page.evaluate(() => window.__arboretum.viewer.getState().viewport.zoom)
        if (Math.abs(z - level) < 0.06) break
        await page.click(z < level ? '[aria-label="Zoom in"]' : '[aria-label="Zoom out"]'); await wait(120)
      }
    },
    /**
     * Camera only (what a reader does with the wheel and a drag): centre the
     * given canvas items (node or scenario uids; all items when empty) at
     * `zoom`, leaving room for the palette on the left.
     */
    async show(uids = [], { zoom = 1, left = 150, top = 110, align = 'center' } = {}) {
      await page.evaluate(([uids, zoom, left, top, align]) => {
        const shell = document.querySelector('[data-testid="canvas"]').getBoundingClientRect()
        const st = window.__arboretum, s = st.viewer.getState(), vp = s.viewport
        const conv = st.project.getState().doc.project.index.conversationByAddress.get(st.view.getState().address)
        const pos = conv?.layout?.positions ?? {}
        const ids = uids.length ? uids : Object.keys(pos)
        const boxes = ids.map(u => {
          const el = document.querySelector(`[data-item-id="${u}"]`)
          const r = el?.getBoundingClientRect()
          const p = pos[u] ?? (r ? { x: (r.left - shell.left) / vp.zoom + vp.x, y: (r.top - shell.top) / vp.zoom + vp.y } : null)
          if (!p) return null
          return { x: p.x, y: p.y, w: r ? r.width / vp.zoom : 300, h: r ? r.height / vp.zoom : 110 }
        }).filter(Boolean)
        const x1 = Math.min(...boxes.map(b => b.x)), y1 = Math.min(...boxes.map(b => b.y)) - 24
        const x2 = Math.max(...boxes.map(b => b.x + b.w)), y2 = Math.max(...boxes.map(b => b.y + b.h))
        const w = shell.width - left, h = shell.height - top
        zoom = Math.min(zoom, (w - 40) / (x2 - x1), (h - 40) / (y2 - y1))
        const y = align === 'top' ? y1 - (top + 40) / zoom : (y1 + y2) / 2 - (top + h / 2) / zoom
        s.setViewport({ zoom, x: (x1 + x2) / 2 - (left + w / 2) / zoom, y })
      }, [uids, zoom, left, top, align])
      await wait(350)
    },
    /** Pan (keeping the zoom) so that item `uid` is fully on the canvas. */
    async ensureVisible(uid) {
      const inView = await page.evaluate(u => {
        const el = document.querySelector(`[data-item-id="${u}"]`), sh = document.querySelector('[data-testid="canvas"]')
        if (!el) return false
        const r = el.getBoundingClientRect(), s = sh.getBoundingClientRect()
        return r.left >= s.left + 150 && r.right <= s.right - 10 && r.top >= s.top + 110 && r.bottom <= s.bottom - 10
      }, uid)
      if (!inView) await ed.show([uid], { zoom: await page.evaluate(() => window.__arboretum.viewer.getState().viewport.zoom) })
    },
    /** Double-click a Line's text (or a Choice/Select row) and type over it; Enter ends. */
    async editText(uid, text, { row, index = 0, key = 'Enter' } = {}) {
      await ed.ensureVisible(uid)
      const target = row ? ed.rowEl(uid, row).first() : page.locator(`[data-item-id="${uid}"] [class*="variant"]`).nth(index)
      await target.dblclick()
      await page.waitForSelector('[data-testid="in-place"] textarea')
      await page.keyboard.press('Control+A')
      await page.keyboard.type(text)
      await page.keyboard.press(key); await wait(200)
      if (row && key === 'Enter') await ed.closeInPlace()
    },
    async typeField(sel, text, { clear = true } = {}) {
      const f = page.locator(`${sel}:is(input, textarea), ${sel} textarea, ${sel} input`).first()
      await f.click()
      if (clear) { await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace') }
      await page.keyboard.type(text); await wait(380)
    },
    async pickFrom(testId, query) {
      await page.click(`[data-testid="${testId}"]`); await wait(120)
      await page.keyboard.type(query); await wait(150)
      await page.keyboard.press('Enter'); await wait(250)
    },
    async blurInspector() { await page.locator('aside[aria-label="Inspector"]').click({ position: { x: 8, y: 8 } }).catch(() => {}); await wait(150) },
    /** Drag a wire from a port of `from` onto the header of `to`. */
    async wire(from, port, to) {
      const p = await page.locator(`[data-item-id="${from}"] [data-port="${port}"]`).boundingBox()
      const t = await page.locator(`[data-item-id="${to}"] header`).boundingBox()
      if (!p || !t) throw new Error(`wire ${from}:${port} → ${to}: not on screen`)
      await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2)
      await page.mouse.down()
      await page.mouse.move(p.x + 40, p.y + 20, { steps: 4 })
      await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 10 })
      await page.mouse.up(); await wait(250)
    },

    /** Click the middle of the wire leaving `from` (its port id prefix, e.g. 'next'). */
    async clickWire(from, port = 'next') {
      const pt = await page.evaluate(sel => { const p = document.querySelector(sel); const l = p.getTotalLength(); const q = p.getPointAtLength(l * 0.5); const m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f } }, `path[data-wire-hit^="${from}>${port}"]`)
      await page.mouse.click(pt.x, pt.y); await wait(250)
      return pt
    },
    /**
     * The browser's folder picker cannot be shown headless: stand in for it
     * with a folder in the origin's private file system, so the editor's
     * real save path (showDirectoryPicker → write every file) runs.
     */
    async fakeFolderPicker(name) {
      await page.evaluate(async name => {
        const root = await navigator.storage.getDirectory()
        try { await root.removeEntry(name, { recursive: true }) } catch { /* fresh */ }
        window.showDirectoryPicker = async () => root.getDirectoryHandle(name, { create: true })
      }, name)
    },
    /** The files in a private-file-system folder, recursively, with their sizes. */
    folderListing: name => page.evaluate(async name => {
      const out = []
      const walk = async (h, pre) => { for await (const [k, v] of h.entries()) { if (v.kind === 'directory') await walk(v, pre + k + '/'); else out.push(pre + k) } }
      await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name), '')
      return out.sort()
    }, name),

    // ── problems ──
    async errorsAndWarnings() { await ed.settle(); return (await ed.diagnostics()).filter(d => d.severity !== 'info') },
    async assertNoErrors() {
      await ed.settle()
      const bad = (await ed.diagnostics('error'))
      if (bad.length) throw new Error('error diagnostics: ' + bad.map(d => `${d.code} ${d.file} ${d.path}`).join(' | '))
      ed.checkedClean = true
    },
    async assertClean() {
      const bad = await ed.errorsAndWarnings()
      if (bad.length) throw new Error('diagnostics: ' + bad.map(d => `${d.severity} ${d.code} ${d.file} ${d.path} ${d.message}`).join(' | '))
      ed.checkedClean = true
    },

    // ── Playtest ──
    play: () => page.locator('aside[aria-label="Playtest"]'),
    async openPlay() {
      if (!(await ed.play().count())) { await page.click('button:has-text("▶ Play") >> nth=0'); await wait(600) }
    },
    async playButton(text) { await ed.play().locator('button', { hasText: text }).first().click(); await wait(300) },
    step: () => page.evaluate(() => { const c = window.__arboretum.play.getState().controller; return c ? JSON.parse(JSON.stringify(c.step)) : null }),
    items: () => page.evaluate(() => { const c = window.__arboretum.play.getState().controller; return c ? JSON.parse(JSON.stringify(c.items)) : [] }),
    async advanceLines(max = 30) {
      for (let i = 0; i < max; i++) {
        const s = await ed.step()
        if (s?.kind === 'line' || s?.kind === 'command') { await ed.play().locator('button', { hasText: /^(Continue|Done)/ }).first().click(); await wait(110) } else return s
      }
      return ed.step()
    },
    async choose(text) {
      await ed.advanceLines()
      const s = await ed.step()
      if (s?.kind !== 'options') throw new Error(`choose "${text}": the run is at ${s?.kind}`)
      await ed.play().locator('button', { hasText: text }).first().click(); await wait(200)
    },
    /** Lines advanced, options chosen by text, check outcomes accepted ('accept') or forced ('force:failure'); the run must end. */
    async playToEnd(answers = [], { result } = {}) {
      for (const a of answers) {
        await ed.advanceLines()
        const s = await ed.step()
        if (a === 'accept') { if (s?.kind !== 'check') throw new Error('expected a check, at ' + s?.kind); await ed.play().locator('button', { hasText: /^Accept/ }).click(); await wait(200) }
        else if (a.startsWith('force:')) {
          if (s?.kind !== 'check') throw new Error('expected a check, at ' + s?.kind)
          const want = a.slice(6)
          await ed.play().locator('button', { hasText: s.outcome === want ? /^Accept/ : 'Force ' + want }).first().click(); await wait(200)
        }
        else await ed.choose(a)
      }
      const s = await ed.advanceLines()
      if (s?.kind !== 'end') throw new Error(`the run did not end: at ${s?.kind} ${JSON.stringify(s).slice(0, 200)}`)
      const items = await ed.items()
      const errs = items.filter(i => i.k === 'error')
      if (errs.length) throw new Error('runtime errors in Playtest: ' + JSON.stringify(errs))
      if (result !== undefined) {
        const end = items.filter(i => i.k === 'end').at(-1)
        if ((end?.result ?? '') !== result) throw new Error(`ended with "${end?.result}", expected "${result}"`)
      }
      ed.playedToEnd = true
      return items
    },
  }
  return ed
}
