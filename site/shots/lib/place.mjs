/*
 * site/shots/lib/place.mjs — where the numbered badges of an annotated
 * screenshot go. Pure geometry, no browser: given the boxes of the things
 * being labelled and the crop, pick for each a badge centre that stays
 * inside the crop, off every labelled box (its own included, unless the
 * box is so large that a corner is the only sensible place) and off the
 * badges already placed. Boxes are { x, y, width, height } in CSS pixels.
 */

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const inside = (a, c) => a.x >= c.x && a.y >= c.y && a.x + a.width <= c.x + c.width && a.y + a.height <= c.y + c.height
export const inflate = (b, d) => ({ x: b.x - d, y: b.y - d, width: b.width + 2 * d, height: b.height + 2 * d })
export const union = boxes => {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x, height: Math.max(...boxes.map(b => b.y + b.height)) - y }
}
export const clampBox = (b, v) => {
  const x = Math.max(v.x, b.x), y = Math.max(v.y, b.y)
  return { x, y, width: Math.max(1, Math.min(v.x + v.width, b.x + b.width) - x), height: Math.max(1, Math.min(v.y + v.height, b.y + b.height) - y) }
}

/** Candidate badge centres around box `b` for a badge of diameter `s`, best first, with a base penalty. */
function candidates(b, s) {
  const r = s / 2, g = 5
  const x1 = b.x, y1 = b.y, x2 = b.x + b.width, y2 = b.y + b.height, cx = b.x + b.width / 2, cy = b.y + b.height / 2
  const out = [
    [x2 + g + r, cy, 0], [x1 - g - r, cy, 1], [x1 + r, y1 - g - r, 2], [x2 - r, y1 - g - r, 2],
    [x1 + r, y2 + g + r, 3], [x2 - r, y2 + g + r, 3], [cx, y1 - g - r, 3], [cx, y2 + g + r, 4],
    [x2 + g + r, y1 - g - r, 5], [x1 - g - r, y1 - g - r, 5], [x2 + g + r, y2 + g + r, 6], [x1 - g - r, y2 + g + r, 6],
    [x2 + g + r, y1 + r, 4], [x1 - g - r, y1 + r, 4],
    // beside, nudged up or down: clear of a neighbouring ring that sits flush above or below
    [x2 + g + r, cy + r / 2, 1.5], [x2 + g + r, cy - r / 2, 1.5], [x2 + g + r, cy + r, 2], [x2 + g + r, cy - r, 2],
    [x1 - g - r, cy + r / 2, 2.5], [x1 - g - r, cy - r / 2, 2.5], [x1 - g - r, cy + r, 3], [x1 - g - r, cy - r, 3],
  ].map(([x, y, p]) => ({ x, y, base: p, own: 0 }))
  // on the ring's corner (half over the box), then just inside it: for large regions
  const on = [[x2, y1], [x1, y1], [x2, y2], [x1, y2]].map(([x, y]) => ({ x, y, base: 20, own: 1 }))
  const inn = [[x1 + g + r, y1 + g + r], [x2 - g - r, y1 + g + r], [x1 + g + r, y2 - g - r], [x2 - g - r, y2 - g - r]].map(([x, y]) => ({ x, y, base: 30, own: 2 }))
  return [...out, ...on, ...inn]
}

/**
 * Place one badge per target. Returns { points: [{x, y}], crop } — the crop
 * may have grown (never beyond `viewport`) when a badge could not fit.
 */
export function placeBadges(targets, crop, viewport, s, reserved = [], insideOnly = [], sides = [], texts = []) {
  const ringed = targets.map(t => inflate(t, 4))
  const placed = []
  let c = { ...crop }
  for (let i = 0; i < targets.length; i++) {
    const t = ringed[i]
    const large = t.width * t.height > 0.2 * c.width * c.height
    let best = null
    for (const k of candidates(t, s).filter(k => !insideOnly[i] || k.own)) {
      const bb = { x: k.x - s / 2 - 2, y: k.y - s / 2 - 2, width: s + 4, height: s + 4 }
      let score = k.base
      const side = sides[i]
      if (side) {
        const cx = t.x + t.width / 2, cy = t.y + t.height / 2
        const ok = side === 'top' ? k.y < t.y : side === 'bottom' ? k.y > t.y + t.height : side === 'left' ? k.x < t.x : k.x > t.x + t.width
        if (!ok) score += 250
        void cx; void cy
      }
      if (!inside(bb, c)) score += inside(bb, viewport) ? 400 : 100000
      for (let j = 0; j < ringed.length; j++) {
        const o = overlap(bb, ringed[j])
        if (!o) continue
        if (j === i) score += large ? (k.own === 1 ? 10 : 60) : (k.own === 1 ? 160 : 300) + o / 10
        else score += 600 + o
      }
      for (const p of [...placed, ...reserved]) if (overlap(bb, p)) score += 5000
      // text on screen (labels, values): covering it is worse than sitting on a ring's corner
      for (const tb of texts) { const o = overlap(bb, tb); if (o) score += 140 + o / 8 }
      if (!best || score < best.score) best = { ...k, bb, score }
    }
    placed.push(best.bb)
    if (!inside(best.bb, c)) c = clampBox(union([c, inflate(best.bb, 6)]), viewport)
  }
  return { points: placed.map(b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })), crop: c }
}

/** The point where the segment from the centre of `a` towards `p` leaves box `a`. */
export function edgePoint(a, p) {
  const cx = a.x + a.width / 2, cy = a.y + a.height / 2
  const dx = p.x - cx, dy = p.y - cy
  if (!dx && !dy) return { x: cx, y: cy }
  const tx = dx ? (a.width / 2) / Math.abs(dx) : Infinity, ty = dy ? (a.height / 2) / Math.abs(dy) : Infinity
  const t = Math.min(tx, ty)
  return { x: cx + dx * t, y: cy + dy * t }
}
