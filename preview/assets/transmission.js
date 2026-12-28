// gedichte.html: the list, the bump chart (*Folge*) and the slopegraph (*Lage*), drawn from the page's
// data for the editions chosen; `a`, `b`, `c` are editions in order of time. The layout is plain
// functions (the tests run them too); the page part follows.

const EDITIONS = ['A', 'B', 'C', 'D']
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const short = (t = '', n = 52) => t.length > n ? `${t.slice(0, n - 2)}…` : t
const entered = (p) => EDITIONS.find((b) => b in p.pos)
const prints = (p) => p.sigla.filter((s) => s.length > 1)
const signed = (d) => `${d > 0 ? '+' : ''}${d}`
const label = (p) => `${p.id}${p.title ? ` · ${p.title}` : ''} — ${p.sigla.join(', ')}${p.moves?.length ? ` · ${p.moves.join(' · ')}` : ''}`
/** The editions of `editions` a poem stands in, with their column. */
const own = (p, editions) => editions.map((b, i) => [b, i]).filter(([b]) => b in p.pos)

/** The indices of a longest increasing run in `xs`: the poems that kept their order. */
function steady(xs) {
  const len = xs.map(() => 1), prev = xs.map(() => -1)
  xs.forEach((x, i) => { for (let j = 0; j < i; j++) if (xs[j] < x && len[j] >= len[i]) { len[i] = len[j] + 1; prev[i] = j } })
  const keep = new Set()
  for (let i = len.indexOf(Math.max(...len)); i >= 0; i = prev[i]) keep.add(i)
  return keep
}

/**
 * One row grid for the editions, so a poem that keeps its place runs straight. They are merged in
 * order: a poem in the longest run that kept its order stays on its row; one that moved, or is new,
 * gets a row of its own after the poem before it. `moved` holds `n43C` where n43 moved into C.
 */
function grid(poems, editions) {
  const rows = [], last = new Map(), cell = {}, moved = new Set()
  for (const b of editions) {
    const seq = poems.filter((p) => b in p.pos).sort((p, q) => p.pos[b] - q.pos[b]).map((p) => p.id)
    const known = seq.filter((id) => last.has(id))
    const keep = steady(known.map((id) => rows.indexOf(last.get(id))))
    const stay = new Set(known.filter((_, k) => keep.has(k)))
    let here = -1
    cell[b] = new Map()
    for (const id of seq) {
      if (stay.has(id)) here = rows.indexOf(last.get(id))
      else {
        if (last.has(id)) moved.add(id + b)
        rows.splice(++here, 0, {})
        last.set(id, rows[here])
      }
      cell[b].set(id, last.get(id))
    }
  }
  const index = new Map(rows.map((row, i) => [row, i]))
  return { rows: rows.length, moved, at: Object.fromEntries(editions.map((b) => [b, new Map([...cell[b]].map(([id, row]) => [id, index.get(row)]))])) }
}

/** `B 25 → C 40 (+15)` for each edition a poem moved into, as places in the editions. */
function moves(p, editions, moved) {
  const mine = own(p, editions).map(([b]) => b)
  return mine.slice(1).filter((b) => moved.has(p.id + b)).map((b) => {
    const a = mine[mine.indexOf(b) - 1]
    return `${a} ${p.pos[a] + 1} → ${b} ${p.pos[b] + 1} (${signed(p.pos[b] - p.pos[a])})`
  })
}

/**
 * How many blocks the moves from edition `a` to `b` make: a block is a run of moved poems adjacent in
 * `a` (among the poems both have) whose places in `b` span no poem that stayed.
 */
function blocks(poems, a, b, moved) {
  const shared = poems.filter((p) => a in p.pos && b in p.pos)
  const byB = [...shared].sort((p, q) => p.pos[b] - q.pos[b]), target = new Map(byB.map((p, i) => [p.id, i])), stays = [0]
  for (const p of byB) stays.push(stays.at(-1) + (moved.has(p.id + b) ? 0 : 1))
  let n = 0, run = false, lo = 0, hi = 0
  for (const p of shared.sort((p, q) => p.pos[a] - q.pos[a])) {
    const t = target.get(p.id)
    if (!moved.has(p.id + b)) run = false
    else if (run && stays[Math.max(hi, t) + 1] === stays[Math.min(lo, t)]) { lo = Math.min(lo, t); hi = Math.max(hi, t) }
    else { run = true; n++; lo = hi = t }
  }
  return n
}

/** A line per step between the editions: what both have, what moved, what came and went. */
function summary(poems, editions, moved) {
  return editions.slice(1).map((b, k) => {
    const a = editions[k], count = (test) => poems.filter(test).length, n = count((p) => a in p.pos && moved.has(p.id + b))
    const parts = blocks(poems, a, b, moved)
    return `<b>${a} → ${b}</b> ${count((p) => a in p.pos && b in p.pos)} gemeinsam · ${n} umgestellt${n ? ` in ${parts} ${parts > 1 ? 'Blöcken' : 'Block'}` : ''} · ${
      count((p) => b in p.pos && !(a in p.pos))} neu · ${count((p) => a in p.pos && !(b in p.pos))} entfallen`
  }).join('<br>')
}

/** A row of the list, and of the pinned bar: id, a place per edition (Δ for two), single prints, title. */
function row(p, editions, moved) {
  const cell = (l) => {
    if (l === 'E') return prints(p).length ? `<a class="on" href="${esc(p.at.E)}" title="${esc(prints(p).join(', '))}">•</a>` : '<i></i>'
    if (!(l in p.pos)) return '<i></i>'
    const m = moved.has(p.id + l), how = m ? `, umgestellt: ${p.moves.find((s) => s.includes(`→ ${l} `))}` : ''
    return `<a class="on${m ? ' moved' : ''}" href="${esc(p.at[l])}" title="${esc(`${l}, ${p.pos[l] + 1}. Stelle${how}`)}">${p.pos[l] + 1}</a>`
  }
  const [a, b] = editions, delta = editions.length === 2 ? `<i class="d">${moved.has(p.id + b) ? signed(p.pos[b] - p.pos[a]) : ''}</i>` : ''
  return `<a href="${esc(p.href)}"${p.aligned ? '' : ' class="unaligned"'} title="${esc(label(p))}">${p.id}</a>${editions.map(cell).join('')}${delta}${cell('E')}<span>${esc(p.title)}</span>`
}

/** The list: grouped by which of the editions (and single prints) have a poem, or sorted. */
function list(poems, editions, moved, sort) {
  const lanes = [...editions, 'E'], num = (p) => Number(p.id.slice(1))
  const key = (p) => lanes.filter((l) => l === 'E' ? prints(p).length : l in p.pos).join('')
  const line = (p) => `<p data-poem="${p.id}">${row(p, editions, moved)}</p>`
  if (sort) {
    const v = (p) => sort === 'n' ? num(p) : p.pos[sort] ?? Infinity
    return [...poems].sort((x, y) => v(x) - v(y) || num(x) - num(y)).map(line).join('')
  }
  const groups = new Map()
  for (const p of [...poems].sort((x, y) => key(x).localeCompare(key(y)) || num(x) - num(y))) groups.set(key(p), [...groups.get(key(p)) ?? [], p])
  const head = (k, n) => `<p class="trm-g"><span>${n}</span>${editions.map((l) => `<b${k.includes(l) ? '' : ' class="off"'}>${l}</b>`).join('')}${
    editions.length === 2 ? '<b>Δ</b>' : ''}<b${k.includes('E') ? '' : ' class="off"'}>E</b></p>`
  return [...groups].map(([k, group]) => head(k, group.length) + group.map(line).join('')).join('')
}

/**
 * A bump chart: a column per edition, its poems in its order on the row grid, a line from a poem to
 * the next edition that has it, coloured by the edition the poem entered. A slanted line is a poem
 * moved, a dashed one skips an edition. Three or more rows that no such line touches fold into a band
 * naming its range per edition, unless `open` holds one of them. Each poem's title stands at the right
 * of its last row.
 */
function bump(poems, editions, { rows, at }, open) {
  const BAND = 16, R = 11, CW = 34, GAP = editions.length > 2 ? 96 : 180, T = 16
  const x = (i) => i * (CW + GAP), TX = x(editions.length - 1) + CW + 8, width = TX + 280
  const loud = new Set()
  for (const p of poems) {
    const o = own(p, editions)
    o.slice(1).forEach(([c, j], k) => {
      const [b, i] = o[k], r1 = at[b].get(p.id), r2 = at[c].get(p.id)
      if (r1 !== r2 || j > i + 1) { loud.add(r1); loud.add(r2) }
    })
  }
  const bands = []
  for (let r = 0, e = 0; r < rows; r = Math.max(e, r + 1)) {
    for (e = r; e < rows && !loud.has(e); e++);
    if (e - r >= 3) bands.push(Array.from({ length: e - r }, (_, k) => r + k))
  }
  const isOpen = (band) => band.some((r) => open.has(r))
  const folded = new Map(bands.filter((band) => !isOpen(band)).flatMap((band) => band.map((r) => [r, band])))
  const top = []
  let end = T
  for (let r = 0; r < rows; r++) {
    const band = folded.get(r)
    if (band && band[0] !== r) top[r] = top[band[0]]
    else { top[r] = end; end += band ? BAND : R }
  }
  const y = (id, b) => top[at[b].get(id)] + 8
  const curve = (x1, y1, x2, y2) => `C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}`
  const body = poems.filter((p) => !own(p, editions).some(([b]) => folded.has(at[b].get(p.id)))).map((p) => {
    const o = own(p, editions)
    const lines = o.slice(1).map(([c, j], k) => {
      const [b, i] = o[k], x1 = x(i) + CW - 4, y1 = y(p.id, b) - 3, y2 = y(p.id, c) - 3, skip = j > i + 1, slant = y1 !== y2
      const cls = [skip && 'skip', slant && 'moved'].filter(Boolean).join(' ')
      return `<path${cls ? ` class="${cls}"` : ''} d="M${x1} ${y1}${curve(x1, y1, x(j) - 3, y2)}"/>`
    }).join('')
    const ids = o.map(([b, i]) => `<a href="${esc(p.at[b])}"><text x="${x(i)}" y="${y(p.id, b)}">${p.id}</text></a>`).join('')
    return `<g data-poem="${p.id}" class="in-${entered(p)}"><title>${esc(label(p))}</title>${lines}${ids}<text class="t" x="${TX}" y="${y(p.id, o.at(-1)[0])}">${esc(short(p.title))}</text></g>`
  }).join('')
  const folds = bands.map((band) => {
    const inside = new Set(band), y0 = top[band[0]], opened = isOpen(band)
    const names = opened ? '' : editions.map((b, i) => {
      const here = poems.filter((p) => inside.has(at[b].get(p.id))).sort((p, q) => p.pos[b] - q.pos[b])
      return here.length ? `<text x="${x(i)}" y="${y0 + 10}">${here[0].id}${here.length > 1 ? `–${here.at(-1).id}` : ''}<tspan> ${here.length}</tspan></text>` : ''
    }).join('')
    return `<g class="band" data-band="${band[0]} ${band.length}" tabindex="0" role="button" aria-expanded="${opened}"><title>${band.length} Zeilen ohne Umstellung: ${
      opened ? 'zuklappen' : 'aufklappen'}</title><rect x="0" y="${y0 + (opened ? 0 : 1)}" width="${width}" height="${opened ? band.length * R : BAND - 3}"/>${names}</g>`
  }).join('')
  const heads = editions.map((b, i) => `<text class="head" x="${x(i)}" y="9">${b}</text>`).join('')
  return `<svg class="trm-bump" width="${width}" height="${end}">${heads}${folds}${body}</svg>`
}

/**
 * A slopegraph on the row grid, unfolded: a line per poem through the editions it stands in, straight
 * where it kept its place, so an edition is as tall as it has poems. `titled`, a line of text per row:
 * with two editions the titles stand on both sides, else beside a poem's last point. `onlyMoved`
 * leaves out the poems that kept their place.
 */
function slopegraph(poems, editions, { rows, at, moved }, titled, onlyMoved) {
  const pair = editions.length === 2, R = titled ? 11 : 600 / Math.max(1, rows - 1), T = 20, GAP = pair ? 280 : 200, X = titled && pair ? 330 : 4
  const x = (i) => X + i * GAP, y = (p, b) => T + at[b].get(p.id) * R
  const text = (p, cx, cy, end) => `<text class="t${end ? ' end' : ''}" x="${cx + (end ? -6 : 6)}" y="${cy + 3}">${end ? `<tspan>${esc(short(p.title, 60))} </tspan>${p.id}` : `${p.id}<tspan> ${esc(short(p.title, 60))}</tspan>`}</text>`
  const body = poems.filter((p) => !onlyMoved || p.moves.length).map((p) => {
    const o = own(p, editions), pts = o.map(([b, i]) => [x(i), y(p, b)])
    const lines = o.slice(1).map(([c, j], k) => {
      const cls = [j > o[k][1] + 1 && 'skip', moved.has(p.id + c) && 'moved'].filter(Boolean).join(' ')
      return `<path${cls ? ` class="${cls}"` : ''} d="M${pts[k].join(' ')}L${pts[k + 1].join(' ')}"/>`
    }).join('')
    const marks = o.map(([b, i]) => `<circle cx="${x(i)}" cy="${y(p, b)}" r="1.5"/>${titled ? '' : `<text x="${x(i) + 4}" y="${y(p, b) + 3}">${p.id} ${p.pos[b] + 1}</text>`}`).join('')
    const titles = !titled ? '' : pair ? o.map(([, i], k) => text(p, ...pts[k], i === 0)).join('') : text(p, ...pts.at(-1), false)
    return `<g data-poem="${p.id}" class="in-${entered(p)}"><title>${esc(label(p))}</title>${
      pts.length > 1 ? `<path class="hit" d="M${pts.map((pt) => pt.join(' ')).join('L')}"/>` : ''}${lines}${marks}${titles}</g>`
  }).join('')
  const axes = editions.map((b, i) => {
    const ys = poems.filter((p) => b in p.pos).map((p) => y(p, b))
    return `<text class="head" x="${x(i)}" y="10">${b} · ${ys.length}</text><line x1="${x(i)}" x2="${x(i)}" y1="${Math.min(...ys)}" y2="${Math.max(...ys)}"/>`
  }).join('')
  return `<svg class="trm-slope" width="${x(editions.length - 1) + (titled ? 380 : 80)}" height="${T + (rows - 1) * R + 10}">${axes}${body}</svg>`
}

// The page: controls, what is drawn, the pinned poem, and the URL (`#bump&BC&n43`).
if (typeof document !== 'undefined') {
  const root = document.querySelector('.trm'), $ = (s) => root.querySelector(s), out = $('[data-trm-out]')
  const all = JSON.parse(document.getElementById('trm-data').textContent)
  let poems = [], editions = EDITIONS, moved = new Set(), pin = '', open = new Set() // `open`: rows of the bump chart's bands unfolded
  const view = () => $('[name="trm-view"]:checked').value

  const draw = (reveal = true) => { // `reveal`: unfold the band the pinned poem is in
    const chosen = $('[data-trm-pair]').value ? [...$('[data-trm-pair]').value] : EDITIONS
    if (chosen.join() !== editions.join()) open.clear() // another grid
    editions = chosen
    poems = all.filter((p) => editions.some((b) => b in p.pos))
    const g = grid(poems, editions), pinned = poems.find((p) => p.id === pin)
    moved = g.moved
    if (pinned && reveal) open.add(g.at[own(pinned, editions)[0][0]].get(pin))
    for (const p of poems) p.moves = moves(p, editions, moved)
    root.style.setProperty('--cells', editions.length + (editions.length === 2 ? 2 : 1))
    $('[data-trm-sum]').innerHTML = summary(poems, editions, moved)
    out.innerHTML = view() === 'list' ? `<div class="trm-list">${list(poems, editions, moved, $('[data-trm-sort]').value)}</div>`
      : view() === 'bump' ? bump(poems, editions, g, open)
      : slopegraph(poems, editions, g, $('[data-trm-slope-titles]').checked, $('[data-trm-slope-moves]').checked)
    mark()
  }
  // The bar repeats the poem's row — id, places, title — and its moves; the poem is lit wherever it is drawn.
  const mark = () => {
    const p = poems.find((v) => v.id === pin)
    $('[data-trm-pin]').hidden = !p
    out.querySelectorAll('[data-poem]').forEach((e) => e.classList.toggle('pinned', e.dataset.poem === pin))
    if (p) $('[data-trm-pin]').innerHTML = row(p, editions, moved) + (p.moves.length ? `<small>umgestellt: ${p.moves.join(' · ')}</small>` : '')
  }
  const save = () => {
    const parts = [view() !== 'list' && view(), $('[data-trm-pair]').value, pin].filter(Boolean)
    history.replaceState(null, '', parts.length ? `#${parts.join('&')}` : location.pathname + location.search)
  }
  const load = () => {
    const parts = location.hash.slice(1).split('&')
    pin = parts.find((p) => /^n\d+$/.test(p)) ?? ''
    const v = parts.find((p) => ['list', 'bump', 'slope'].includes(p)) ?? (pin ? 'bump' : 'list')
    $(`[name="trm-view"][value="${v}"]`).checked = true
    $('[data-trm-pair]').value = parts.find((p) => /^[A-D]{2}$/.test(p)) ?? ''
    draw()
    out.querySelector(`g[data-poem="${pin}"]`)?.scrollIntoView({ block: 'center' })
  }
  const toggle = (band) => {
    const [first, n] = band.dataset.band.split(' ').map(Number), rows = Array.from({ length: n }, (_, k) => first + k)
    if (rows.some((r) => open.has(r))) rows.forEach((r) => open.delete(r))
    else open.add(first)
    draw(false)
    out.querySelector(`[data-band="${band.dataset.band}"]`).focus({ preventScroll: true })
  }
  root.addEventListener('change', () => { draw(); save() })
  out.addEventListener('keydown', (event) => {
    const band = ['Enter', ' '].includes(event.key) && event.target.closest('[data-band]')
    if (band) { event.preventDefault(); toggle(band) }
  })
  out.addEventListener('click', (event) => {
    const band = event.target.closest('[data-band]')
    if (band) return toggle(band)
    const g = event.target.closest('svg g[data-poem]')
    if (!g) return
    event.preventDefault()
    pin = pin === g.dataset.poem ? '' : g.dataset.poem
    mark()
    save()
  })
  addEventListener('hashchange', load)
  root.hidden = false
  load()
}
