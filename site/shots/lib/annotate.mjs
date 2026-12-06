/*
 * site/shots/lib/annotate.mjs — annotated screenshots of the real editor.
 *
 * shoot(page, file, opts) resolves each target to a box, decides the crop
 * (the union of `crop` targets, else of everything labelled, padded),
 * places a numbered badge beside each callout (place.mjs: off the thing it
 * labels, off the other badges, inside the crop), injects an overlay into
 * the page — rings, badges, optional dimming of everything outside the
 * labelled regions, arrows for "drag from here to here", key chips for
 * "press Tab" — screenshots the crop, removes the overlay and writes a
 * sidecar JSON next to the PNG with the legend (number → label). The site
 * build prints that legend as a numbered list under the image, so the
 * numbers on the picture and in the text are the same by construction.
 *
 * opts: {
 *   callouts: [{ target, label }],          target: a selector, a { box }, or a Locator
 *   crop: target | [targets], pad: 16,      the region to keep (default: every target, padded)
 *   dim: false,                             darken everything outside the callout rings
 *   arrows: [{ from, to, label? }],         a labelled arrow gets a badge too
 *   keys: [{ keys: ['Tab'], at, label? }],  keycap chips beside a target (or the crop's top right)
 *   span: target,                           widen the crop to this element's full width (a panel)
 *   within: target,                         never show beyond this element
 *   noRing: false,                          badges only
 *   keepToasts: false,                      notifications are hidden unless the shot is about one
 * }
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, statSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { clampBox, edgePoint, inflate, placeBadges, union } from './place.mjs'

export const MARK = '#e6157f'

async function boxOf(page, t) {
  if (!t) return null
  if (Array.isArray(t)) return union(await Promise.all(t.map(x => boxOf(page, x))))
  if (t.box) return t.box
  if (typeof t === 'object' && 'x' in t && 'width' in t) return t
  const loc = typeof t === 'string' ? page.locator(t).first() : t
  // panels scroll: bring the element into view (never the canvas, which pans instead)
  const inCanvas = await loc.evaluate(e => !!e.closest('[data-testid="canvas"]')).catch(() => true)
  if (!inCanvas) await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {})
  const b = await loc.boundingBox({ timeout: 4000 }).catch(() => null)
  if (!b) throw new Error(`annotate: nothing on screen for ${typeof t === 'string' ? t : 'a locator'}`)
  return b
}

let optimiser
function optimise(file) {
  if (optimiser === undefined) { try { execFileSync('convert', ['-version'], { stdio: 'ignore' }); optimiser = true } catch { optimiser = false } }
  if (!optimiser) return
  const tmp = file + '.opt.png'
  try {
    // lossless: same pixels, stronger zlib settings, no metadata
    execFileSync('convert', [file, '-strip', '-define', 'png:compression-level=9', tmp], { stdio: 'ignore' })
    if (statSync(tmp).size < statSync(file).size) renameSync(tmp, file); else rmSync(tmp)
  } catch { rmSync(tmp, { force: true }) }
}

export async function shoot(page, file, opts = {}) {
  const vp = page.viewportSize()
  const viewport = { x: 0, y: 0, width: vp.width, height: vp.height }
  const callouts = opts.callouts ?? []
  const boxes = []
  for (const c of callouts) boxes.push(await boxOf(page, c.target))
  const arrows = []
  for (const a of opts.arrows ?? []) arrows.push({ ...a, fromBox: await boxOf(page, a.from), toBox: await boxOf(page, a.to) })
  const keys = []
  for (const k of opts.keys ?? []) keys.push({ ...k, atBox: k.at ? await boxOf(page, k.at) : null })

  const pad = opts.pad ?? 16
  const cropTargets = opts.crop ? (Array.isArray(opts.crop) ? opts.crop : [opts.crop]) : null
  let crop
  if (cropTargets) crop = union(await Promise.all(cropTargets.map(t => boxOf(page, t))))
  else {
    const all = [...boxes, ...arrows.flatMap(a => [a.fromBox, a.toBox]), ...keys.map(k => k.atBox).filter(Boolean)]
    crop = all.length ? union(all) : viewport
  }
  crop = clampBox(inflate(crop, pad), viewport)
  // `span`: take the full width of this element (a panel), so labels and text are not cut
  if (opts.span) { const sb = await boxOf(page, opts.span); crop = clampBox({ x: sb.x, y: crop.y, width: sb.width, height: crop.height }, viewport) }
  // `within`: never show beyond this element (the canvas, a panel)
  const bounds = opts.within ? clampBox(await boxOf(page, opts.within), viewport) : viewport
  crop = clampBox(crop, bounds)
  const size = Math.round(Math.max(24, Math.min(40, Math.max(crop.width, crop.height * 1.4) * 0.036)))

  // arrow badges sit at the arrow's middle; reserve them before placing callout badges
  const arrowGeo = arrows.map(a => {
    const fc = { x: a.fromBox.x + a.fromBox.width / 2, y: a.fromBox.y + a.fromBox.height / 2 }
    const tc = { x: a.toBox.x + a.toBox.width / 2, y: a.toBox.y + a.toBox.height / 2 }
    const p1 = edgePoint(inflate(a.fromBox, 2), tc), p2 = edgePoint(inflate(a.toBox, 6), fc)
    return { p1, p2, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 } }
  })
  const reserved = arrowGeo.filter((g, i) => arrows[i].label).map(g => ({ x: g.mid.x - size / 2, y: g.mid.y - size / 2, width: size, height: size }))
  // where text is drawn inside the crop (text nodes and form values): badges avoid covering it
  const texts = await page.evaluate(c => {
    const out = []
    const inC = r => r.width > 0 && r.height > 0 && r.right > c.x && r.left < c.x + c.width && r.bottom > c.y && r.top < c.y + c.height
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!n.textContent.trim()) continue
      const rg = document.createRange(); rg.selectNodeContents(n)
      for (const r of rg.getClientRects()) if (inC(r)) out.push({ x: r.left, y: r.top, width: r.width, height: r.height })
      if (out.length > 1500) break
    }
    for (const el of document.querySelectorAll('input, textarea, select')) {
      const v = el.tagName === 'SELECT' ? el.selectedOptions[0]?.textContent : el.value || el.placeholder
      if (!v) continue
      const r = el.getBoundingClientRect()
      if (!inC(r)) continue
      const cs = getComputedStyle(el), pad = parseFloat(cs.paddingLeft) || 8
      const width = Math.min(r.width - pad, v.length * parseFloat(cs.fontSize) * 0.6)
      out.push({ x: r.left + pad, y: r.top + r.height * 0.2, width, height: r.height * 0.6 })
    }
    return out
  }, crop)
  const placed = placeBadges(boxes, crop, bounds, size, reserved, callouts.map(c => !!c.inside), callouts.map(c => c.side), texts)
  crop = placed.crop

  // key chips: beside their target (below it), else top right of the crop
  const chipH = Math.round(size * 0.95)
  const keyGeo = keys.map(k => {
    const text = k.keys.join(' + ')
    const w = Math.round(chipH * 0.62 * Math.max(2.2, text.length * 0.62 + 1.2))
    if (k.atBox) return { x: Math.min(k.atBox.x + k.atBox.width / 2 - w / 2, crop.x + crop.width - w - 6), y: k.atBox.y + k.atBox.height + 8, w, h: chipH, text }
    return { x: crop.x + crop.width - w - 10, y: crop.y + 10, w, h: chipH, text }
  })
  for (const g of keyGeo) { g.x = Math.max(crop.x + 4, g.x); if (g.y + g.h > crop.y + crop.height - 4) g.y = crop.y + crop.height - g.h - 4 }

  const legend = []
  const badges = []
  callouts.forEach((c, i) => { legend.push({ n: legend.length + 1, label: c.label }); badges.push({ n: legend.length, ...placed.points[i] }) })
  arrows.forEach((a, i) => { if (a.label) { legend.push({ n: legend.length + 1, label: a.label }); badges.push({ n: legend.length, ...arrowGeo[i].mid }) } })
  keys.forEach(k => { if (k.label) legend.push({ n: null, label: k.label, keys: k.keys }) })

  await page.evaluate(({ boxes, badges, arrowGeo, keyGeo, size, dim, noRing, mark, vp, keepToasts }) => {
    const root = document.createElement('div')
    root.id = '__shot_overlay'
    Object.assign(root.style, { position: 'fixed', inset: '0', zIndex: '2147483647', pointerEvents: 'none', fontFamily: "'Inter Variable', Inter, system-ui, sans-serif" })
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('width', vp.width); svg.setAttribute('height', vp.height)
    Object.assign(svg.style, { position: 'absolute', inset: '0' })
    const ring = b => {
      const x = Math.max(1.5, b.x - 4), y = Math.max(1.5, b.y - 4)
      return { x, y, w: Math.min(vp.width - 1.5, b.x + b.width + 4) - x, h: Math.min(vp.height - 1.5, b.y + b.height + 4) - y }
    }
    if (dim && boxes.length) {
      const p = document.createElementNS(ns, 'path')
      let d = `M0 0H${vp.width}V${vp.height}H0Z`
      for (const b of boxes) { const r = ring(b); d += `M${r.x} ${r.y}v${r.h}h${r.w}v${-r.h}Z` }
      p.setAttribute('d', d); p.setAttribute('fill', 'rgba(0,0,0,0.58)'); p.setAttribute('fill-rule', 'evenodd')
      svg.appendChild(p)
    }
    const defs = document.createElementNS(ns, 'defs')
    defs.innerHTML = `<marker id="__ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${mark}" stroke="#fff" stroke-width="1"/></marker>`
    svg.appendChild(defs)
    for (const g of arrowGeo) {
      const curve = `M${g.p1.x} ${g.p1.y}L${g.p2.x} ${g.p2.y}`
      for (const [stroke, w, extra] of [['#fff', 8, {}], [mark, 4.5, { 'marker-end': 'url(#__ah)' }]]) {
        const l = document.createElementNS(ns, 'path')
        l.setAttribute('d', curve); l.setAttribute('stroke', stroke); l.setAttribute('stroke-width', w); l.setAttribute('fill', 'none'); l.setAttribute('stroke-linecap', 'round')
        if (stroke === mark) l.setAttribute('stroke-dasharray', '10 6')
        for (const [k, v] of Object.entries(extra)) l.setAttribute(k, v)
        svg.appendChild(l)
      }
    }
    root.appendChild(svg)
    if (!noRing) for (const b of boxes) {
      const r = ring(b), el = document.createElement('div')
      Object.assign(el.style, { position: 'absolute', left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', border: `3px solid ${mark}`, borderRadius: '7px', boxShadow: '0 0 0 1.5px #fff, inset 0 0 0 1px rgba(255,255,255,0.85)', boxSizing: 'border-box' })
      root.appendChild(el)
    }
    for (const b of badges) {
      const el = document.createElement('div')
      el.textContent = String(b.n)
      Object.assign(el.style, { position: 'absolute', left: b.x - size / 2 + 'px', top: b.y - size / 2 + 'px', width: size + 'px', height: size + 'px', borderRadius: '50%', background: mark, color: '#fff', font: `700 ${Math.round(size * 0.58)}px/1 'Inter Variable', Inter, system-ui, sans-serif`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 0 2.5px #fff, 0 2px 6px rgba(0,0,0,0.55)', fontVariantNumeric: 'tabular-nums' })
      root.appendChild(el)
    }
    for (const k of keyGeo) {
      const el = document.createElement('div')
      Object.assign(el.style, { position: 'absolute', left: k.x + 'px', top: k.y + 'px', height: k.h + 'px', minWidth: k.w + 'px', padding: '0 10px', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', borderRadius: '7px', background: '#fff', color: '#111', border: `2.5px solid ${mark}`, boxShadow: '0 3px 0 rgba(0,0,0,0.35), 0 2px 8px rgba(0,0,0,0.45)', font: `700 ${Math.round(k.h * 0.5)}px/1 'Inter Variable', Inter, system-ui, sans-serif` })
      el.textContent = k.text
      root.appendChild(el)
    }
    document.body.appendChild(root)
    // notifications that happen to be up are not part of the step (unless the step is about one)
    if (!keepToasts) { const st = document.createElement('style'); st.id = '__shot_style'; st.textContent = '[aria-label="Notifications"]{visibility:hidden!important}'; document.head.appendChild(st) }
  }, { boxes, badges, arrowGeo, keyGeo, size, dim: !!opts.dim, noRing: !!opts.noRing, mark: MARK, vp, keepToasts: !!opts.keepToasts })
  await page.waitForTimeout(60)
  mkdirSync(dirname(file), { recursive: true })
  const clip = { x: Math.round(crop.x), y: Math.round(crop.y), width: Math.round(crop.width), height: Math.round(crop.height) }
  await page.screenshot({ path: file, clip, animations: 'disabled', caret: 'hide' })
  await page.evaluate(() => { document.getElementById('__shot_overlay')?.remove(); document.getElementById('__shot_style')?.remove() })
  optimise(file)
  const sidecar = { width: clip.width, height: clip.height, legend }
  writeFileSync(file.replace(/\.png$/, '.json'), JSON.stringify(sidecar, null, 2) + '\n')
  return sidecar
}
