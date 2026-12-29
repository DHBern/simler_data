// varianten-*.html: what the reader can choose, the keys and the minimap; the overview's sort.
// What a choice leaves of the poem is plain functions (the tests run them too); the page part follows.
//
// A place, as its line of the apparatus carries it: `cat`, the rule's `step`, and `apart`, the pairs
// of columns that read otherwise there (`1-3`); a whole line more or less is a place too. A choice:
// the categories (`cats`), the steps left out (`steps`) and the columns (`shown`), as lists.
//
// What a place is depends on the columns shown: `settled` gives the pairs a rule settles, with the
// depth of its step (`{ '1-2': 3 }`), `cascade` what a step of that depth makes of a place, `own`
// what the place is where that does not cover every pair shown.

const both = (pair, shown) => pair.split('-').every((w) => shown.includes(w))
const judged = ({ apart, settled, own }, shown, cascade) => {
  const depths = apart.filter((pair) => both(pair, shown)).map((pair) => settled[pair] ?? 0)
  return depths.length && depths.every(Boolean) ? cascade[Math.max(...depths)] : own
}

const differs = ({ apart }, shown) => apart.some((pair) => both(pair, shown))
/** Whether the steps left out and the columns shown leave a place, whatever its category. */
const remains = (place, { steps, shown }) => !steps.includes(place.step) && differs(place, shown)
const isOn = (place, choice) => choice.cats.includes(place.cat) && remains(place, choice)

/** How often each key comes up. */
const tally = (keys) => keys.reduce((n, key) => ({ ...n, [key]: (n[key] ?? 0) + 1 }), {})
/** Places per category, chosen or not; and per pair of columns, shown or not, each pair judged alone. */
const perCategory = (places, choice) => tally(places.filter((p) => remains(p, choice)).map((p) => p.cat))
const perPair = (places, { cats, steps }, cascade) => tally(places.flatMap((p) => p.apart.filter((pair) => {
  const { cat, step } = judged(p, pair.split('-'), cascade)
  return cats.includes(cat) && !steps.includes(step)
})))

const summary = (n, total, sigla) => `${n} von ${total} Segmenten ${n === 1 ? 'weicht' : 'weichen'} ab (${sigla.join(', ')})`

/** The sign after each reading of a place, given its columns: the first shown is the lemma, null is not shown. */
function signs(readings, shown) {
  const seen = readings.map((columns) => columns.some((w) => shown.includes(w)))
  const [first, last] = [seen.indexOf(true), seen.lastIndexOf(true)]
  return seen.map((on, i) => !on ? null : i === first ? ' ]' : i === last ? '' : ';')
}

/** The columns shown that do not read what most of those shown read; all of them where no reading is shared. */
const departing = (readings, shown) => {
  const left = readings.map((columns) => columns.filter((w) => shown.includes(w)))
  const most = Math.max(...left.map((columns) => columns.length))
  const majority = most > 1 ? left.findIndex((columns) => columns.length === most) : -1
  return left.filter((_, i) => i !== majority).flat()
}

/** Bins of a strip as a path, neighbours as one. */
const cells = (bins) => {
  const on = new Set(bins)
  return [...on].filter((b) => !on.has(b - 1)).map((b) => {
    let end = b + 1
    while (on.has(end)) end++
    return `M0 ${b}h1v${end - b}H0z`
  }).join('')
}

/** From row `at` (-1: none) to the next of `rows` in the direction `by`, round the end. */
const nextRow = (rows, at, by) => by > 0 ? rows.find((i) => i > at) ?? rows[0]
  : rows.findLast((i) => i < at) ?? rows.at(-1)

const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]

if (typeof document !== 'undefined') {
  // Pointing at a variant marks the readings that answer it, which share its apparatus id.
  const table = document.querySelector('.synopsis')
  let linked = []
  table?.addEventListener('mouseover', ({ target }) => {
    const group = target.closest('.var')?.dataset.group
    linked.forEach((el) => el.classList.remove('is-linked'))
    linked = group ? $$(`[data-group="${group}"]`, table) : []
    linked.forEach((el) => el.classList.add('is-linked'))
  })

  const synopsis = document.querySelector('[data-synopsis]')
  if (synopsis) setUp(synopsis)

  // The overview, sorted by any of its counts, the largest first; by poem, as built.
  const sort = document.querySelector('[data-syn-sort]')
  const body = document.querySelector('[data-syn-rows]'), built = body && [...body.rows]
  sort?.addEventListener('change', () => {
    const key = sort.value
    body.append(...key ? built.toSorted((a, b) => b.getAttribute(key) - a.getAttribute(key)) : built)
  })
}

/** A synopsis: everything follows from the controls, read anew at each change. */
function setUp(synopsis) {
  const $ = (selector) => synopsis.querySelector(selector)
  const cats = $$('[data-syn-cat]', synopsis), steps = $$('[data-syn-ignore]', synopsis), columns = $$('[data-syn-witness]', synopsis)
  const strips = $$('.syn-strip svg, .syn-map svg', synopsis).map((svg) => ({
    w: svg.closest('[data-w]').dataset.w, bins: Math.max(svg.viewBox.baseVal.width, svg.viewBox.baseVal.height),
    paths: $$('path[data-cat]', svg),
  }))
  const model = $('[data-syn-model]'), map = $('[data-syn-map]')
  const sigla = columns.map((c) => c.parentNode.textContent.trim())
  const marks = Map.groupBy($$('.synopsis .var', synopsis), (el) => el.dataset.group)
  const cascade = Object.fromEntries(steps.map((c) => [c.dataset.depth, {
    cat: c.closest('[data-cat]').dataset.cat, step: c.dataset.synIgnore, state: 'proposed', rule: `${c.parentNode.textContent.trim()} · Regel`,
  }]))
  // `built` is a place as the page came, `own` that or, with the model's types taken back, open.
  const place = (el) => ({
    el, marks: marks.get(el.dataset.group) ?? [], apart: el.dataset.apart?.split(' ') ?? [],
    settled: Object.fromEntries(el.dataset.settled?.split(' ').map((pair) => pair.split(':')) ?? []),
    built: { cat: el.dataset.cat, step: el.dataset.step, state: marks.get(el.dataset.group)?.[0].dataset.state },
    readings: $$('.rdg', el).map((rdg) => ({ rdg, sign: rdg.querySelector('.sep'), columns: $$('[data-w]', rdg).map((s) => s.dataset.w) })),
  })
  const rows = $$('.synopsis tbody tr[id]', synopsis).map((el) => ({
    el, places: $$('.app-list li', el).map(place), has: $$('td[data-w]:not(.gap)', el).map((td) => td.dataset.w),
  }))
  const places = rows.flatMap((row) => row.places)
  const sets = $$('.syn-register li', synopsis).map(place)
  const folds = new Map($$('.syn-register .syn-cat', synopsis).map((el) => [el.dataset.cat, el]))
  const pairs = $$('[data-syn-pairs] td[data-pair]', synopsis)
  let choice, on = [] // `on`: the rows that differ, by index

  // What each place is now. A model's types taken back count as open, as before it was asked.
  const retype = () => {
    const taken = model && !model.checked
    synopsis.toggleAttribute('data-no-model', !!taken)
    for (const p of [...places, ...sets]) {
      p.own = taken && p.el.dataset.by === 'model' ? { cat: 'open', state: 'open' } : p.built
      const now = judged(p, choice.shown, cascade)
      if (now === p.now) continue
      Object.assign(p, { now, cat: now.cat, step: now.step })
      for (const el of [p.el, ...p.marks]) el.dataset.cat = now.cat
      for (const el of p.marks) el.dataset.state = now.state
      // The label of the type it has over all prints gives way to the rule's.
      if (now.rule) p.el.dataset.rule = now.rule
      else delete p.el.dataset.rule
    }
  }

  const refresh = () => {
    const checked = (boxes, key) => boxes.filter((c) => c.checked).map((c) => c.dataset[key])
    choice = { cats: checked(cats, 'synCat'), steps: checked(steps, 'synIgnore'), shown: checked(columns, 'synWitness') }
    const { shown } = choice
    retype()
    synopsis.dataset.hide = columns.filter((c) => !c.checked).map((c) => c.dataset.synWitness).join(' ')
    for (const g of $$('[data-syn-steps]', synopsis)) g.toggleAttribute('data-off', !choice.cats.includes(g.dataset.cat))

    for (const p of places) {
      const off = !isOn(p, choice)
      for (const el of [p.el, ...p.marks]) el.toggleAttribute('data-off', off)
      signs(p.readings.map((r) => r.columns), shown).forEach((sign, i) => {
        const { rdg, sign: sep } = p.readings[i]
        rdg.hidden = sign === null
        rdg.classList.toggle('lem', sign === ' ]')
        sep.textContent = sign ?? ''
      })
    }
    // A row with nothing left to show is quiet; one only hidden witnesses have is not shown.
    for (const { el, places: own, has } of rows) {
      el.classList.toggle('quiet', !own.some((p) => isOn(p, choice)))
      el.classList.toggle('unseen', !has.some((w) => shown.includes(w)))
    }
    const seen = rows.filter(({ el }) => !el.classList.contains('unseen'))
    on = [...rows.keys()].filter((i) => !rows[i].el.matches('.quiet, .unseen'))
    document.querySelector('[data-syn-sum]').textContent = summary(on.length, seen.length, sigla.filter((_, i) => columns[i].checked))
    count(0)

    const left = perCategory(places, choice)
    for (const { parentNode: chip, dataset } of cats) chip.dataset.n = chip.querySelector('.n').textContent = left[dataset.synCat] ?? 0
    register()
    matrix()
    paint()
    // A bundle's bands span the columns shown: one more would take width from the text.
    for (const th of $$('.synopsis tr.unit th', synopsis)) th.colSpan = 1 + shown.length + synopsis.hasAttribute('data-apparatus')
    frame()
  }

  // A set of readings stands in the fold of its category as it is now, the most frequent first.
  const register = () => {
    for (const { el, cat, step } of sets) {
      el.toggleAttribute('data-off', !choice.cats.includes(cat) || choice.steps.includes(step))
      const list = folds.get(cat)?.querySelector('ol')
      if (list && el.parentNode !== list) list.insertBefore(el, [...list.children].find((o) => +o.dataset.n < +el.dataset.n) ?? null)
    }
    for (const fold of folds.values()) fold.querySelector('.count').textContent = $$('li:not([data-off])', fold).length
  }

  // The strips, in the colours of the places that show: where a print departs from the others shown.
  const paint = () => {
    const at = {} // `column category` to the rows
    rows.forEach((row, i) => {
      for (const p of row.places) {
        if (isOn(p, choice)) for (const w of departing(p.readings.map((r) => r.columns), choice.shown)) (at[`${w} ${p.cat}`] ??= []).push(i)
      }
    })
    for (const { w, bins, paths } of strips) for (const path of paths) {
      path.setAttribute('d', cells((at[`${w} ${path.dataset.cat}`] ?? []).map((i) => Math.floor(i * bins / rows.length))))
    }
  }

  const matrix = () => {
    const n = perPair(places, choice, cascade), most = Math.max(1, ...Object.values(n))
    for (const td of pairs) {
      const k = td.textContent = n[td.dataset.pair] ?? 0
      td.style.setProperty('--k', (k / most).toFixed(2))
      td.title = td.title.replace(/\d+ Stellen$/, `${k} Stellen`)
    }
  }

  // The counter beside *nur Abweichungen*, and n and p, which step through the rows it counts.
  const count = (at) => { $('[data-syn-count]').textContent = on.length ? `(${at ? `${at} von ` : ''}${on.length})` : '' }
  const step = (by) => {
    const at = nextRow(on, rows.findIndex(({ el }) => el.matches(':target')), by)
    if (at === undefined) return
    location.hash = rows[at].el.id
    rows[at].el.scrollIntoView({ block: 'center' })
    count(on.indexOf(at) + 1)
  }
  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    // A box keeps the focus once clicked, but takes no letters.
    if (document.activeElement.matches('select, textarea, input:not([type="checkbox"])')) return
    if (event.key === 'n') step(1)
    else if (event.key === 'p') step(-1)
  })

  // The minimap: a frame over the rows on screen, and a click or a drag goes to the row at that
  // height. Its axis is the rows, hidden ones too.
  const area = map?.querySelector('.syn-map'), box = map?.querySelector('.syn-frame')
  let queued = false
  const frame = () => {
    if (!map || queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      const inView = [...rows.keys()].filter((i) => {
        const { top, bottom, height } = rows[i].el.getBoundingClientRect()
        return height && bottom >= 0 && top <= innerHeight
      })
      box.hidden = !inView.length
      box.style.top = `${inView[0] / rows.length * 100}%`
      box.style.height = `${(inView.at(-1) - inView[0] + 1) / rows.length * 100}%`
    })
  }
  if (map) {
    map.hidden = false
    const go = (event) => {
      const { top, height } = area.getBoundingClientRect()
      const at = Math.max(0, Math.floor((event.clientY - top) / height * rows.length))
      const visible = rows.filter(({ el }, i) => el.offsetParent && i >= at)
      visible[0]?.el.scrollIntoView({ block: 'start' })
    }
    area.addEventListener('pointerdown', (event) => { area.setPointerCapture(event.pointerId); go(event) })
    area.addEventListener('pointermove', (event) => { if (area.hasPointerCapture(event.pointerId)) go(event) })
    addEventListener('scroll', frame, { passive: true })
    addEventListener('resize', frame)
  }

  // On a narrow screen the controls start folded under *Ansicht*; on a wide one they are always open.
  const narrow = matchMedia('(max-width: 40rem)')
  const fit = () => { $('[data-syn-view]').open = !narrow.matches }
  fit()
  narrow.addEventListener('change', fit)

  // The row number is a link to its segment; clicking it copies that link, too.
  synopsis.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-syn-link]')
    if (!link) return
    navigator.clipboard?.writeText(link.href).then(() => {
      link.classList.add('copied')
      setTimeout(() => link.classList.remove('copied'), 1200)
    }, () => {})
  })

  // What was chosen is kept across poems; which witnesses are shown belongs to the poem.
  const { get, set } = previewStore
  const lists = [[cats, 'synCat', 'syn-cats', ' '], [steps, 'synIgnore', 'syn-steps', '|']]
  for (const [boxes, key, name, by] of lists) {
    const kept = get(name)?.split(by)
    if (kept) for (const c of boxes) c.checked = kept.includes(c.dataset[key])
  }
  const save = () => {
    for (const [boxes, key, name, by] of lists) set(name, boxes.filter((c) => c.checked).map((c) => c.dataset[key]).join(by))
    if (model) set('syn-model', model.checked ? 'on' : 'off')
  }
  if (model) model.checked = get('syn-model') !== 'off'

  // Every other control writes one attribute, and the stylesheet reacts.
  const others = $$('[data-syn]', synopsis), name = (c) => `syn-${c.dataset.syn === 'colour' ? 'colouring' : c.dataset.syn}`
  const apply = (c) => {
    if (c.type === 'checkbox') synopsis.toggleAttribute(`data-${c.dataset.syn}`, c.checked)
    else synopsis.dataset[c.dataset.syn] = c.value
  }
  for (const c of others) {
    const value = get(name(c))
    if (value && c.type === 'checkbox') c.checked = value === 'on'
    // Against a column belongs to the poem: column 2 is another witness in the next.
    else if (value && !/^w/.test(value) && [...c.options].some((o) => o.value === value)) c.value = value
    apply(c)
    c.addEventListener('change', () => { apply(c); set(name(c), c.type === 'checkbox' ? (c.checked ? 'on' : 'off') : c.value); refresh() })
  }
  const update = () => { refresh(); save() }
  for (const c of [...cats, ...steps, ...columns, ...model ? [model] : []]) c.addEventListener('change', update)

  // All, none, or as the page came: the boxes of the button's row, but for steps not in view.
  for (const button of $$('[data-syn-preset]', synopsis)) button.addEventListener('click', () => {
    const how = button.dataset.synPreset
    for (const c of $$('input', button.closest('.syn-row'))) {
      if (!c.closest('[data-off]')) c.checked = how === 'all' || (how === 'default' && c.defaultChecked)
    }
    update()
  })
  refresh()
}
