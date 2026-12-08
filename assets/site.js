/*
 * site/assets/site.js — the documentation site's few behaviours, no
 * framework: the theme toggle (the system's theme until the reader picks
 * one, then remembered), the navigation drawer on phones, the lightbox
 * (tap a screenshot to see it full size; tap again or Esc to close), and the
 * search box over the prebuilt search.json (loaded on first focus).
 */
(function () {
  var root = document.documentElement
  var base = document.body.getAttribute('data-base') || '/'

  // ── on phones the page contents start folded, so the page itself comes first ──
  var tocDetails = document.querySelector('.toc details')
  if (tocDetails && window.matchMedia('(max-width: 640px)').matches) tocDetails.removeAttribute('open')

  // ── theme ──
  var themeBtn = document.querySelector('.theme-btn')
  if (themeBtn) themeBtn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
    root.setAttribute('data-theme', next)
    try { localStorage.setItem('arboretum_docs_theme', next) } catch { /* private mode */ }
  })

  // ── drawer ──
  var menuBtn = document.querySelector('.menu-btn')
  var scrim = document.querySelector('.scrim')
  function setNav(open) {
    document.body.classList.toggle('nav-open', open)
    menuBtn.setAttribute('aria-expanded', String(open))
    menuBtn.setAttribute('aria-label', open ? 'Close the navigation' : 'Open the navigation')
    scrim.hidden = !open
    if (open) { var cur = document.querySelector('.sidebar [aria-current]') || document.querySelector('.sidebar a'); if (cur) cur.focus() }
  }
  if (menuBtn) {
    menuBtn.addEventListener('click', function () { setNav(!document.body.classList.contains('nav-open')) })
    scrim.addEventListener('click', function () { setNav(false) })
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { setNav(false); menuBtn.focus() } })
  }

  // ── lightbox ──
  var lb = document.querySelector('.lightbox')
  var lbImg = lb && lb.querySelector('img')
  var lastFocus = null
  function closeLb() { lb.hidden = true; lbImg.removeAttribute('src'); document.body.style.overflow = ''; if (lastFocus) lastFocus.focus() }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.zoom')
    if (!a || e.metaKey || e.ctrlKey) return
    e.preventDefault()
    lastFocus = a
    var img = a.querySelector('img')
    lbImg.src = a.getAttribute('href')
    lbImg.alt = img ? img.alt : ''
    // natural size (the PNG is 2×): show at 1 CSS px per screenshot px when it fits the width, else fit
    var w = img ? Number(img.getAttribute('width')) : 0
    lbImg.style.width = w && w / 2 <= window.innerWidth ? (w / 2) + 'px' : ''
    lb.classList.toggle('fit', !w || w / 2 > window.innerWidth)
    lb.hidden = false
    document.body.style.overflow = 'hidden'
    lb.querySelector('.lb-close').focus()
  })
  if (lb) {
    lb.addEventListener('click', function (e) { if (e.target === lb || e.target === lbImg || e.target.classList.contains('lb-close')) closeLb() })
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !lb.hidden) closeLb() })
  }

  // ── search ──
  var input = document.getElementById('search')
  var list = document.getElementById('results')
  var index = null, active = -1
  function load() {
    if (index) return Promise.resolve(index)
    return fetch(base + 'search.json').then(function (r) { return r.json() }).then(function (j) { index = j; return j })
  }
  function escapeHtml(s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  function highlight(text, terms) {
    var out = escapeHtml(text)
    terms.forEach(function (t) { out = out.replace(new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>') })
    return out
  }
  function snippet(x, terms) {
    var lx = x.toLowerCase(), i = -1
    terms.some(function (t) { i = lx.indexOf(t); return i >= 0 })
    if (i < 0) return x.slice(0, 120)
    var s = Math.max(0, i - 50)
    return (s ? '…' : '') + x.slice(s, s + 140) + (s + 140 < x.length ? '…' : '')
  }
  function search(q) {
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return []
    var hits = []
    index.forEach(function (e) {
      var t = e.t.toLowerCase(), x = (e.x || '').toLowerCase(), score = 0
      for (var i = 0; i < terms.length; i++) {
        var term = terms[i], s = 0
        if (t === term) s += 30; else if (t.indexOf(term) === 0) s += 16; else if (t.indexOf(term) >= 0) s += 10
        if (x.indexOf(term) >= 0) s += 2
        if (!s) return
        score += s
      }
      if (!e.p) score += 3
      hits.push({ e: e, score: score })
    })
    hits.sort(function (a, b) { return b.score - a.score })
    return hits.slice(0, 12).map(function (h) { return h.e })
  }
  function render(q) {
    var res = search(q)
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    active = -1
    if (!q.trim()) { list.hidden = true; list.innerHTML = ''; return }
    list.innerHTML = res.length ? res.map(function (e, i) {
      return '<li><a role="option" id="r' + i + '" href="' + e.u + '"><span class="r-t">' + highlight(e.t, terms) + '</span>' +
        '<span class="r-p">' + escapeHtml(e.p ? e.p : e.s) + '</span>' + (e.x ? '<span class="r-x">' + highlight(snippet(e.x, terms), terms) + '</span>' : '') + '</a></li>'
    }).join('') : '<li class="none">Nothing found for “' + escapeHtml(q) + '”.</li>'
    list.hidden = false
  }
  function move(d) {
    var items = list.querySelectorAll('a')
    if (!items.length) return
    if (active >= 0) items[active].removeAttribute('aria-selected')
    active = (active + d + items.length) % items.length
    items[active].setAttribute('aria-selected', 'true')
    items[active].scrollIntoView({ block: 'nearest' })
    input.setAttribute('aria-activedescendant', items[active].id)
  }
  if (input) {
    input.addEventListener('focus', function () { load() })
    input.addEventListener('input', function () { load().then(function () { render(input.value) }) })
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
      else if (e.key === 'Enter') { var a = list.querySelectorAll('a')[active < 0 ? 0 : active]; if (a) { e.preventDefault(); location.href = a.href } }
      else if (e.key === 'Escape') { input.value = ''; list.hidden = true }
    })
    document.addEventListener('click', function (e) { if (!e.target.closest('.search')) list.hidden = true })
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); input.focus() }
    })
  }
})()
