/**
 * What the synopsis must not lose: which words vary, which reading answers
 * which across the witnesses, and the difference between a witness that has
 * nothing here and one whose cell repeats an earlier segment.
 *
 *     node --import tsx --test test/synopsis.test.ts
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'

import { CATEGORIES, loadSynopses, numberLines, SETTINGS, STEPS } from '../alignments'
import { findingsPage } from '../page'
import { synopsesPage, synopsisHref, synopsisPage } from '../synopsis'

/**
 * An Alignment JSON document, as `alignment/pipeline.py` writes them. A row
 * gives each witness its readings column by column (`''`: a gap there), or
 * null where the witness has no text, and the relations of its columns.
 */
interface Row {
  cells: Record<string, string[] | null>
  head?: boolean
  copy?: Record<string, string>
  refs?: Record<string, string[]>
  relations?: Record<number, object>
}

/** A type the pipeline's rule step wrote. */
const rule = (type: string, name: string) => ({ type, by: 'rule', rule: name })

function alignment(sources: Record<string, string>, rows: Row[], meta: object = {}) {
  const witnesses = Object.entries(sources).map(([siglum, source]) => ({ siglum, name: siglum, source, tokens: [] as { t: string }[] }))
  const segments = rows.map((row, i) => {
    const cells: Record<string, object> = {}
    const columns: { spans: Record<string, [number, number]>, relation?: object }[] = []
    for (const w of witnesses) {
      const readings = row.cells[w.siglum]
      if (!readings) {
        cells[w.siglum] = { missing: true }
        continue
      }
      const start = w.tokens.length
      readings.forEach((text, c) => {
        if (!text) return
        if (w.tokens.length > start) w.tokens.push({ t: ' ' })
        ;(columns[c] ??= { spans: {} }).spans[w.siglum] = [w.tokens.length, w.tokens.length + 1]
        w.tokens.push({ t: text })
      })
      cells[w.siglum] = { span: [start, w.tokens.length], ...(row.copy?.[w.siglum] ? { copy_of: row.copy[w.siglum] } : {}) }
    }
    for (const [c, relation] of Object.entries(row.relations ?? {})) columns[Number(c)].relation = relation
    const roles = row.head ? Object.fromEntries(Object.keys(sources).filter((s) => row.cells[s]).map((s) => [s, 'head'])) : {}
    return { id: `s${i + 1}`, number: i + 1, roles, cells, columns, ...(row.refs ? { refs: row.refs } : {}) }
  })
  return { format: 'alignment-json', format_version: '1.0', meta, settings: { filters: [] }, witnesses, segments }
}

const EXPORT = alignment({ A: 'tei/A_1648.xml#n69', F42A: 'tei/F42A.xml#n69' }, [
  { cells: { A: ['Liebgedicht'], F42A: null }, head: true },
  { cells: { A: ['ich', 'nimmermehr'], F42A: ['ich', 'glaube'] }, copy: { F42A: 's1' },
    refs: { A: ['A-l0001'], F42A: ['F42A-l0001'] } },
  { cells: { A: ['auff', 'Gott'], F42A: ['auf', 'Gott'] }, refs: { A: ['A-l0002'], F42A: ['F42A-l0002'] },
    relations: { 0: rule('spelling', 'doubled letters') } },
], {
  created_at: '2026-09-28T19:00:00.000+02:00', updated_at: '2026-09-29T02:10:44.000+02:00',
  align_algorithm: 'cgsa',
})

/** A bundle: two poems in one alignment, as `n1` holds 41 psalms. */
const BUNDLE = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7' }, [1, 2, 3, 4].map((n) => {
  const words = n % 2 ? ['Psalm', String(n)] : ['ein', 'vers']
  return { cells: { A: words, B: words }, head: n % 2 === 1 }
}))

async function load() {
  const dir = await mkdtemp(join(tmpdir(), 'synopsis-'))
  await writeFile(join(dir, 'n69.json'), JSON.stringify(EXPORT), 'utf8')
  // The machine's alignment of the same poem sits beside it and is not a synopsis.
  await writeFile(join(dir, 'n69.auto.json'), JSON.stringify(EXPORT), 'utf8')

  // Beside it, what the alignment was made from: where each line stands in the
  // print. A witness without one simply gets no link.
  const imports = join(dir, 'lines')
  await mkdir(imports, { recursive: true })
  await writeFile(join(imports, 'n69-A_1648.csv'), 'id,line\nA-l0001,1\nA-l0002,3\n', 'utf8')
  return loadSynopses(dir, imports)
}

async function loadBundle() {
  const dir = await mkdtemp(join(tmpdir(), 'bundle-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(BUNDLE), 'utf8')
  return (await loadSynopses(dir))[0]
}

test('a poem is read once, with its title, witnesses and variants', async () => {
  const [synopsis, ...rest] = await load()
  assert.equal(rest.length, 0)
  assert.equal(synopsis.id, 'n69')
  assert.equal(synopsis.title, 'Liebgedicht') // the head segment names the poem
  assert.deepEqual(synopsis.witnesses.map((w) => w.siglum), ['A', 'F42A'])
  assert.equal(synopsis.witnesses[0].href, 'A_1648.html#n69') // back to the text it came from
  assert.equal(synopsis.variants, 2) // one wording, one spelling
})

test('a poem whose document marks no heading is titled by the import, else by its id', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'heads-'))
  const plain = alignment(SOURCES('A', 'B'), [{ cells: { A: ['a'], B: ['b'] } }])
  for (const id of ['n25', 'n26']) await writeFile(join(dir, `${id}.json`), JSON.stringify(plain), 'utf8')
  await writeFile(join(dir, 'n69.json'), JSON.stringify(EXPORT), 'utf8')
  const synopses = await loadSynopses(dir, '', '', new Map([['n25', 'Abendgeſang.'], ['n69', 'LXXV.']]))
  assert.deepEqual(synopses.map((s) => s.title), ['Abendgeſang.', 'n26', 'Liebgedicht'])
  assert.match(synopsisPage(synopses[0]), /<title>n25 · Abendgeſang\. · Varianten/)
  assert.match(synopsisPage(synopses[1]), /<title>n26 · Varianten/)
})

test('words that vary keep the id that pairs them across witnesses', async () => {
  const [synopsis] = await load()
  const cells = synopsis.segments[1].cells
  assert.deepEqual(cells.A.map((run) => [run.text, run.group]),
    [['ich ', null], ['nimmermehr', '2-2']])
  // The same id in the other column is what lets the page mark the pair.
  assert.equal(cells.F42A.find((run) => run.group === '2-2')?.text, 'glaube')
})

test('a missing witness and a copied cell are told apart on the page', async () => {
  const [synopsis] = await load()
  const page = synopsisPage(synopsis)
  assert.match(page, /<td class="gap" data-w="2" title="fehlt in F42A"><span class="gap-label">fehlt<\/span><\/td>/)
  assert.match(page, /<td class="copy" data-w="2" title="wie Segment 1">/)
  assert.equal((page.match(/class="var" data-group="2-2"/g) ?? []).length, 2) // the pair, one per column
  assert.match(page, /<th data-w="1"><a href="A_1648\.html#n69">A<\/a><\/th>/)
})

test('the overview lists what is aligned, and says so when nothing is', async () => {
  const synopses = await load()
  assert.match(synopsesPage(synopses), /varianten-n69\.html/)
  assert.match(synopsesPage([]), /Noch keine Ausrichtung/)
})

test("a place keeps the type the pipeline's rules gave it; one nobody typed is open", async () => {
  const [synopsis] = await load()
  const [, wording, spelling] = synopsis.segments

  // `auff`/`auf` is one word twice; `nimmermehr`/`glaube` is two words.
  assert.deepEqual(spelling.apparatus[0].relation, { type: 'spelling', by: 'rule', rule: 'doubled letters' })
  assert.equal(spelling.apparatus[0].category, 'orthography')
  assert.equal(spelling.apparatus[0].state, 'proposed')
  assert.equal(wording.apparatus[0].relation, undefined)
  assert.equal(wording.apparatus[0].category, 'open')

  // The page carries the category, so the reader can switch it off and colour by it.
  const page = synopsisPage(synopsis)
  assert.match(page, /<span class="var" data-group="3-1" data-cat="orthography" data-step="doubled letters" data-state="proposed"/)
  assert.match(page, /<span class="var" data-group="2-2" data-cat="open"/)
  assert.match(page, /<span class="app-rel" data-by="rule" title="Regel, nicht bestätigt · doubled letters">Schreibung/)
})

test('a witness that reads nothing is a difference, and a row without one is quiet', async () => {
  const [synopsis] = await load()
  // The heading segment: F42A has no text there at all.
  assert.equal(synopsis.segments[0].differs, true)
  const quiet = synopsisPage(await loadBundle())
  assert.match(quiet, /<tr id="seg-2" class="quiet">/)
})

test('each place carries the step of the rule cascade that settled it, for the reader to leave out', async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7', C: 'tei/C_1663_dok.xml#n7' }, [
    { cells: { A: ['Liebe', 'ſinnen/', 'figur', 'auff'], B: ['liebe', 'ſinnen', 'figur', 'auf'], C: ['liebe', 'ſinnen', 'geſtalt', 'auf'] },
      relations: { 0: rule('orthographic', 'case'), 1: rule('punctuation', 'punctuation'), 3: { type: 'spelling' } } },
  ])
  const dir = await mkdtemp(join(tmpdir(), 'filters-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const [synopsis] = await loadSynopses(dir)
  const [capital, virgule, word, confirmed] = synopsis.segments[0].apparatus

  // The rule's own step; for a person's type, which has none, the last step of that type.
  assert.deepEqual([capital, virgule, word, confirmed].map((e) => e.step), ['case', 'punctuation', undefined, 'spelling variants'])
  assert.deepEqual([capital, virgule, word].map((e) => e.category), ['orthography', 'punctuation', 'open'])
  const page = synopsisPage(synopsis)
  assert.match(page, /<span class="var" data-group="1-1" data-cat="orthography" data-step="case" data-state="proposed"/)
  assert.match(page, /<span class="var" data-group="1-3" data-cat="open" data-state="open"/) // nothing to leave out

  // Which columns read alike, for colouring against one witness: A and B share `figur`.
  assert.deepEqual(word.alike, { A: ['A', 'B'], B: ['A', 'B'], C: ['C'] })
  assert.match(synopsisPage(synopsis), /data-group="1-3"[^>]* data-alike="1 2"><b>figur<\/b>/)
})

test('an omission is an addition or a deletion, typed or not, unless the others read different words', async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7', C: 'tei/C_1663_dok.xml#n7' }, [
    { cells: { A: ['', 'und', 'elend'], B: ['ſich', '', 'himmel'], C: ['ſich', '', ''] },
      relations: { 0: rule('omission', 'gap'), 2: { type: 'lexical', by: 'model' } } },
  ])
  const dir = await mkdtemp(join(tmpdir(), 'omission-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const [synopsis] = await loadSynopses(dir)
  assert.deepEqual(synopsis.segments[0].apparatus.map((e) => [e.category, e.state, e.step]),
    [['added', 'proposed', undefined], ['deleted', 'open', undefined], ['word', 'proposed', undefined]])
})

test("a person's classification stands, and says the place is settled", async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7' }, [{ cells: { A: ['auff', 'figur'], B: ['auf', 'gestalt'] } }])
  ;(doc.segments[0].columns[0] as object as { relation: object }).relation = { type: 'lexical' }
  ;(doc.segments[0].columns[1] as object as { relation: object }).relation = { type: 'lexical', significant: true }
  const dir = await mkdtemp(join(tmpdir(), 'person-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const [synopsis] = await loadSynopses(dir)
  // The rules would call `auff`/`auf` a spelling; a person said otherwise, and wins.
  assert.deepEqual(synopsis.segments[0].apparatus.map((e) => [e.category, e.state]),
    [['word', 'confirmed'], ['word', 'significant']])
})

test('how far the witnesses are apart is graded', async () => {
  const [synopsis] = await load()
  // Two readings between two witnesses is the lowest degree there is.
  assert.equal(synopsis.segments[1].apparatus[0].degree, 1)
  assert.match(synopsisPage(synopsis), /data-degree="1"/)
})

test('the page offers the reading options, and the script that drives them', async () => {
  const [synopsis] = await load()
  const page = synopsisPage(synopsis)

  for (const control of ['colour', 'varying', 'apparatus']) {
    assert.match(page, new RegExp(`data-syn="${control}"`))
  }
  // A chip per category, with its count; a box per filter and per witness.
  assert.equal((page.match(/data-syn-cat=/g) ?? []).length, CATEGORIES.length)
  assert.match(page, /<label class="syn-chip"[^>]* data-n="1"><input type="checkbox" data-syn-cat="orthography"> Orthographie <span class="n">1<\/span>/)
  // A box per step of the cascade, all on by default.
  assert.equal((page.match(/data-syn-ignore="[^"]+" data-depth="\d" checked>/g) ?? []).length, STEPS.length)
  assert.match(page, /title="ck\/k, th\/t[^"]*"><input type="checkbox" data-syn-ignore="spelling variants" data-depth="9" checked> Schreibvarianten/)
  // The steps stand under the category they settle.
  assert.match(page, /<span class="syn-steps" data-cat="punctuation" data-syn-steps><span class="syn-steps-of">Interpunktion:<\/span> <label[^>]*><input type="checkbox" data-syn-ignore="punctuation" data-depth="2" checked> Interpunktion<\/label><\/span>/)
  assert.match(page, /<span class="syn-steps" data-cat="orthography" data-syn-steps><span class="syn-steps-of">Orthographie:<\/span>[^]*?Schreibvarianten[^]*?<\/span>/)
  // The default is what the settings say; the categories and the steps each have all, default and none.
  assert.match(page, /data-syn-cat="unclear" checked>/)
  assert.equal((page.match(/data-syn-preset="default"/g) ?? []).length, 2)
  assert.equal((page.match(/data-syn-witness=/g) ?? []).length, synopsis.witnesses.length)
  // The legend stands right under the options, not under the table.
  assert.ok(page.indexOf('class="syn-legend') < page.indexOf('<table class="synopsis">'))
  assert.match(page, /<td[^>]* data-w="1"/)
  // Only what a synopsis needs: the reading pages' script is not loaded here.
  assert.match(page, /<link rel="stylesheet" href="assets\/synopsis\.css">/)
  assert.match(page, /<script src="assets\/synopsis\.js">/)
  assert.doesNotMatch(page, /assets\/preview\.js/)
})

test('the apparatus of a segment lists its readings', async () => {
  const [synopsis] = await load()
  const page = synopsisPage(synopsis)

  // A column beside the rows: the heading only A has is a whole line more; the two others hold a place each.
  assert.match(page, /<th class="app">Apparat<\/th>/)
  assert.equal((page.match(/<td class="app"><ul class="app-list">/g) ?? []).length, 3)
  assert.match(page, /<\/td>\s*<td class="app"><ul class="app-list">\s*<li data-group="2-2"/) // the last cell of its row
  // Each entry carries what the reader's choice is matched against.
  assert.match(page, /<li data-group="3-1" data-cat="orthography" data-step="doubled letters" data-apart="1-2">/)
  // Lemma, bracket, the departing readings with their sigla.
  assert.match(page, /<li data-group="2-2"[^>]*>\s*<span class="rdg lem">nimmermehr <i data-w="1">A<\/i><span class="sep"> ]<\/span><\/span> <span class="rdg">glaube <i data-w="2">F42A<\/i><span class="sep"><\/span><\/span>/)
})

test('the apparatus groups witnesses that read alike, and says where one reads nothing', async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7', C: 'tei/C_1663_dok.xml#n7', D: 'tei/D_1688.xml#n7' }, [
    { cells: { A: ['vertrawe', 'mir'], B: ['vertraue', 'mir'], C: ['vertraue', ''], D: ['glaube nicht', 'mir'] } },
  ])
  const dir = await mkdtemp(join(tmpdir(), 'lemma-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const page = synopsisPage((await loadSynopses(dir))[0])
  assert.match(page, /<span class="rdg lem">vertrawe <i data-w="1">A<\/i><span class="sep"> ]<\/span><\/span> <span class="rdg">vertraue <i data-w="2">B<\/i> <i data-w="3">C<\/i><span class="sep">;<\/span><\/span> <span class="rdg">glaube nicht <i data-w="4">D<\/i>/)
  assert.match(page, /<span class="rdg lem">mir <i data-w="1">A<\/i> <i data-w="2">B<\/i> <i data-w="4">D<\/i><span class="sep"> ]<\/span><\/span> <span class="rdg"><em>fehlt<\/em> <i data-w="3">C<\/i>/)
})

test('a strip per print, upright beside the table and flat above it: a hole where it has no text', async () => {
  const [synopsis] = await load()
  const page = synopsisPage(synopsis)
  assert.match(page, /<div class="syn-glance"><span class="syn-stack"><span class="syn-strip" data-w="1"><b>A<\/b><svg viewBox="0 0 3 1"/)
  const map = page.slice(page.indexOf('<aside class="syn-aside'), page.indexOf('</aside>'))
  assert.match(map, /hidden data-syn-map/) // the script shows it
  assert.match(map, /<b data-w="2">F42A<\/b>/)
  // F42A has no heading: its strip starts one row down; the open place in row 2 is painted, the spelling in row 3 is not shown at first.
  assert.match(map, /<svg data-w="2" viewBox="0 0 1 3"[^>]*><path class="has" d="M0 1h1v2H0z"\/><path data-cat="orthography" d=""\/>/)
  assert.match(map, /<path data-cat="open" d="M0 1h1v1H0z"\/>/)
  assert.match(map, /<i class="syn-frame"><\/i>/)
  assert.doesNotMatch(page, /<a href="#seg-\d+"><title>/) // the strips are pictures; the minimap jumps
})

test('inside a variant, only the characters that differ are marked', async () => {
  const [synopsis] = await load()
  const page = synopsisPage(synopsis)

  // `auff` against `auf` is one letter, not a whole word.
  assert.match(page, /data-cat="orthography"[^>]*>auf<b>f<\/b><\/span>/)
  // Another word is marked whole.
  assert.match(page, /data-cat="open"[^>]*><b>glaube<\/b><\/span>/)
})

test('a bundle is divided into the poems its headings mark', async () => {
  const bundle = await loadBundle()
  assert.deepEqual(bundle.units.map((u) => [u.n, u.title, u.start]), [[1, 'Psalm 1', 1], [2, 'Psalm 3', 3]])
  assert.deepEqual(bundle.segments.map((s) => s.unit), [0, 0, 1, 1])

  // A run of heading segments is one heading told by several witnesses, not
  // several poems: `n69` opens with three of them and is one poem.
  const [single] = await load()
  assert.equal(single.units.length, 1)
  assert.equal(single.units[0].title, 'Liebgedicht')
})

test('a bundle is read poem by poem, a single poem without the apparatus of it', async () => {
  const bundle = synopsisPage(await loadBundle())
  assert.equal((bundle.match(/<tbody>/g) ?? []).length, 2)
  assert.match(bundle, /<span class="unit-n">2\/2<\/span> <b>Psalm 3<\/b>[\s\S]*?2 Segmente · 0 Varianten/)
  // The bands are a bundle's business, and are off until the reader asks.
  assert.match(bundle, /data-syn="units"/)
  assert.match(bundle, /<nav class="syn-units[^>]*>[\s\S]*?href="#seg-3"/)

  const [single] = await load()
  const page = synopsisPage(single)
  assert.equal((page.match(/<tbody>/g) ?? []).length, 1)
  assert.doesNotMatch(page, /syn-units|tr class="unit"|data-syn="units"/)
})

test('a segment can be linked to and counted', async () => {
  const [synopsis] = await load()
  const page = synopsisPage(synopsis)

  assert.match(page, /<td class="num"[^>]*><a\s+href="#seg-2" data-syn-link>2<\/a><\/td>/)
  assert.match(page, /<output class="syn-count" data-syn-count/)
})

test('a reading links back to the line it was taken from', async () => {
  const [synopsis] = await load()
  // `A-l0002` stands third in the print: two lines the print sets apart are one
  // imported line, which is why the map is written and not counted here.
  assert.deepEqual(synopsis.lines, { 'A-l0001': 1, 'A-l0002': 3 })

  const page = synopsisPage(synopsis)
  assert.match(page, /<a class="line-link no-print"[^>]*href="A_1648\.html#n69-l3">/)
  // F42A has no line map, and a heading has no line at all.
  assert.doesNotMatch(page, /href="[^"]*F42A[^"]*#n69-l/)
  assert.equal((page.match(/class="line-link no-print"/g) ?? []).length, 2)
})

test('a file of another format is refused, with what to do', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'stale-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify({ ...BUNDLE, format: 'textalign-alignment' }), 'utf8')
  await assert.rejects(loadSynopses(dir), /n7\.json is not Alignment JSON; regenerate it/)
})

test('a document aligned by TextAlign says so, and a witness without a source is not linked', async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: '' }, [{ cells: { A: ['ein'], B: ['eyn'] } }],
    { align_algorithm: 'dekker', aligned_by: { tool: 'textalign', version: '0.1.0', algorithm: 'dekker', normalizer: 'RuleNormalizer' } })
  delete (doc.witnesses[1] as { source?: string }).source
  const dir = await mkdtemp(join(tmpdir(), 'by-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const page = synopsisPage((await loadSynopses(dir))[0])
  assert.match(page, /Automatisch ausgerichtet mit TextAlign 0\.1\.0, Verfahren <code>dekker, RuleNormalizer<\/code>;/)
  assert.match(page, /<th data-w="1"><a href="A_1648\.html#n7">A<\/a><\/th>\s*<th data-w="2">B<\/th>/)
})

test("a model's other pairing of the lines is marked on its rows, not shown in their place", async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7' },
    [{ cells: { A: ['ein'], B: ['eyn'] } }, { cells: { A: ['vers'], B: ['vers'] } }])
  const proposals = [{ rows: ['s1', 's2'], segments: [{ ...doc.segments[0], id: 's1-1', columns: [] }],
    by: 'model', model: 'm', rationale: 'one verse' }]
  const dir = await mkdtemp(join(tmpdir(), 'proposed-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify({ ...doc, proposals }), 'utf8')
  const [synopsis] = await loadSynopses(dir)
  assert.deepEqual(synopsis.segments.map((s) => s.proposal?.rows), [[1, 2], [1, 2]])
  const page = synopsisPage(synopsis)
  assert.equal((page.match(/<tr id="seg-/g) ?? []).length, 2) // the rows as they are
  assert.match(page, /data-syn-link>1<\/a><span class="pairing" title="Das Modell m schlägt vor, die Zeilen der Segmente 1–2 anders zu paaren: one verse\./)
  assert.match(page, /<p class="lead syn-summary"><output[^>]*>1 von 2 Segmenten weicht ab \(A, B\)<\/output> · 2 andere Zeilenpaarungen vorgeschlagen · /)
})

test('the rows the alignment editor doubts are marked, with its reasons', async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7' },
    [{ cells: { A: ['ein'], B: ['eyn'] } }, { cells: { A: ['vers'], B: ['vers'] } }])
  const dir = await mkdtemp(join(tmpdir(), 'doubts-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const estimate = join(await mkdtemp(join(tmpdir(), 'estimate-')), 'estimate.json') // beside documents/, not in it
  await writeFile(estimate, JSON.stringify({ poems: { n7: { doubts: { s2: ['B is missing'] },
    typos: [{ segment: 's1', readings: { A: 'ein', B: 'eyn' }, letters: 'i/y' }] } } }), 'utf8')
  const [synopsis] = await loadSynopses(dir, '', estimate)
  assert.deepEqual(synopsis.segments.map((s) => s.doubts), [[], ['B is missing']])
  const page = synopsisPage(synopsis)
  assert.match(page, /data-syn-link>2<\/a><span class="doubt" title="Ausrichtung zweifelhaft: B is missing">\?<\/span>/)
  assert.match(page, / · 1 Segment zweifelhaft ausgerichtet · /)
  assert.match(synopsesPage([synopsis]), /<td class="num">1<\/td>\s*<\/tr>/) // the overview's column
  // The probable typos, by row number, as the Hinweise page lists them.
  assert.deepEqual(synopsis.typos, [{ n: 1, readings: { A: 'ein', B: 'eyn' }, letters: 'i/y' }])
  const typo = { href: `${synopsisHref('n7')}#seg-1`, title: 'n7 · Segment 1', file: 'n7', detail: 'i/y: A ein · B eyn' }
  assert.match(findingsPage([], [], [], [typo]),
    /Mögliche Transkriptionsfehler \(aus den Varianten\) <span class="flag">1<\/span>[\s\S]*?<a href="varianten-n7\.html#seg-1">n7 · Segment 1<\/a>/)
  // Without a measurement nothing is marked, and nothing fails.
  assert.equal((await loadSynopses(dir, '', join(dir, 'none.json')))[0].doubtful, 0)
})

test('the page says first what a reader acts on and whether a person checked it; at its foot, who aligned and typed it', async () => {
  const [synopsis] = await load()
  assert.match(synopsisPage(synopsis), /<p class="lead syn-summary"><output data-syn-sum[^>]*>3 von 3 Segmenten weichen ab \(A, F42A\)<\/output> · <span title="[^"]*">noch ungeprüft<\/span><\/p>/)
  assert.match(synopsisPage(synopsis), /Automatisch ausgerichtet in LERA, Verfahren <code>cgsa<\/code>, zuletzt geändert am 29\.09\.2026;\s+Typen: 1 von Regeln; Datei/)
  assert.match(synopsesPage([synopsis]), /<td><b class="basis" data-basis="lera">LERA<\/b><\/td>/)
  // A place a person typed is a row a person worked on.
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7' },
    [{ cells: { A: ['ein'], B: ['eyn'] }, relations: { 0: { type: 'spelling' } } }, { cells: { A: ['vers'], B: ['vers'] } }],
    { aligned_by: { tool: 'textalign', algorithm: 'dekker' } })
  const dir = await mkdtemp(join(tmpdir(), 'basis-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const [checked] = await loadSynopses(dir)
  assert.match(synopsisPage(checked), /1 von 2 Segmenten weicht ab \(A, B\)<\/output> · <b class="basis" data-basis="person">von Hand geprüft<\/b> 1 von 2 Segmenten<\/p>/)
  assert.match(synopsisPage(checked), /Typen: 1 bestätigt;/)
  assert.match(synopsesPage([checked]), /TextAlign<\/b> <b class="basis" data-basis="person">geprüft<\/b><\/td>/)
})

test("a poem's variants are summed up by category, and by pair of witnesses", async () => {
  const doc = alignment({ A: 'tei/A_1648.xml#n7', B: 'tei/B_1653.xml#n7', C: 'tei/C_1663_dok.xml#n7' }, [
    { cells: { A: ['vnd', 'figur'], B: ['und', 'figur'], C: ['und', 'geſtalt'] }, relations: { 0: rule('orthographic', 'u/v, i/j') } },
    { cells: { A: ['vnd'], B: ['und'], C: ['und'] }, relations: { 0: rule('orthographic', 'u/v, i/j') } },
  ])
  const dir = await mkdtemp(join(tmpdir(), 'mix-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const [synopsis] = await loadSynopses(dir)
  const page = synopsisPage(synopsis)
  // The totals at the foot, with one bar, a part per category.
  assert.match(page, /In allen Textzeugen 3 Varianten <span class="syn-mix"><i data-cat="orthography" style="flex-grow:2" title="Orthographie 2"><\/i><i data-cat="open"[^>]*flex-grow:1/)
  // The register in a fold per category, in its colour; each set says how often, for the script to keep the order.
  assert.match(page, /<details class="syn-cat" data-cat="orthography" open>\s*<summary>Orthographie <span class="count">1<\/span><\/summary>\s*<ol><li data-cat="orthography"[^>]* data-n="2"><b>vnd<\/b>/)
  // Each place names the pairs of columns that read otherwise there, for the matrix.
  assert.match(page, /<li data-group="[^"]+" data-cat="open" data-apart="1-3 2-3">/)
  // As first shown, `vnd`/`und` (orthography) is not counted, so A and B are 0 apart; `figur`/`geſtalt` puts C 1 from both.
  assert.match(page, /<tr><th>A<\/th><td><\/td><td data-pair="1-2" style="--k:0\.00" title="A gegen B: 0 Stellen">0<\/td><td data-pair="1-3" style="--k:1\.00" title="A gegen C: 1 Stellen">1<\/td><\/tr>/)
  assert.doesNotMatch(synopsisPage((await load())[0]), /syn-pairs/) // two witnesses: the poem's own count

  // The overview: a bar and a sparkline per poem, every count to sort by, and every reading set by category.
  const overview = synopsesPage([synopsis, { ...synopsis, id: 'n8' }])
  assert.match(overview, /<tr data-variants="3" data-doubtful="0" data-segments="2" data-added="0" data-deleted="0" data-word="0" data-grammar="0" data-punctuation="0" data-orthography="2"[^>]*>/)
  assert.match(overview, /<option value="data-word">Wortvariante<\/option>/)
  assert.match(overview, /<td><span class="syn-stack"><span class="syn-strip"><svg viewBox="0 0 2 1"/)
  assert.doesNotMatch(overview.split('syn-stack')[1], /<a href="#seg/)
  assert.match(overview, /<summary>Lesarten: 2 verschiedene an 6 Stellen[^<]*<\/summary>\s*<details class="syn-cat" data-cat="orthography">\s*<summary>Orthographie <span class="count">1 verschiedene an 4 Stellen<\/span><\/summary>\s*<ol><li>\s*<b>vnd<\/b> <span class="sep">\|<\/span> <b>und<\/b>\s*<span class="count">×4 in 2 Gedichten<\/span>\s*<span class="places"><a href="varianten-n7\.html#seg-\d+">n7<\/a> <a href="varianten-n8\.html#seg-\d+">n8<\/a>/)
  // A set found once is listed too, in its poem only.
  assert.match(synopsesPage([synopsis]), /<span class="count">×2<\/span>\s*<span class="places"><a href="varianten-n7\.html#seg-\d+">n7<\/a><\/span>/)
})

test('the page says which export it was built from', async () => {
  const page = synopsisPage((await load())[0])
  assert.match(page, /ausgerichtet in LERA, Verfahren <code>cgsa<\/code>, zuletzt geändert am 29\.09\.2026;/)
  assert.match(page, /<span class="syn-swatch"><span class="gap-key"><\/span> kein Text<\/span>/) // the legend
})

test('the lines of an aligned poem are numbered where the reader can reach them', () => {
  const html = '<section id="n69"><div class="tei-lg"><div class="tei-l">a</div>' +
    '<div class="tei-l r-c">b</div></div></section>' +
    '<section id="n70"><div class="tei-l">c</div></section>'
  const out = numberLines(html, new Set(['n69']))

  assert.match(out, /<div id="n69-l1" class="tei-l">a/)
  assert.match(out, /<div id="n69-l2" class="tei-l r-c">b/)
  assert.doesNotMatch(out, /id="n69-lg/) // `tei-lg` is not a line
  assert.doesNotMatch(out, /id="n70-l1"/) // that poem has no alignment
})

test('a witness absent from the row is not an omission at every place in it', async () => {
  const [synopsis] = await load()
  const [head, wording] = synopsis.segments

  // F42A has no text in the heading at all, so it weighs on nothing there.
  assert.equal(head.apparatus.length, 0)
  // Two witnesses both reading something: a substitution, not an omission.
  assert.equal(wording.apparatus[0].omission, false)
})

test('the colouring modes and their legend come from one table', async () => {
  const page = synopsisPage((await load())[0])

  // By type first, the default; the page starts so.
  assert.match(page, /data-syn="colour"[\s\S]*?value="type"[\s\S]*?value="variance"[\s\S]*?value="change"/)
  assert.doesNotMatch(page, /value="state"/) // how settled a type is, every mode shows by its underline
  assert.match(page, /<div data-synopsis data-colour="type">/)
  // Against each witness, by its column.
  assert.match(page, /<option value="w2">gegen F42A<\/option>/)
  // The swatch is a mark like any other, so the stylesheet colours both at once.
  assert.match(page, /<span class="syn-keys" data-for="variance">[\s\S]*?<span class="var" data-degree="1">/)
  // By type, the chips are the legend: each carries its category, and so its colour.
  assert.match(page, /<span class="syn-keys" data-for="type"><\/span>/)
  assert.match(page, /<label class="syn-chip" data-cat="word" title="[^"]*" data-n="\d+"><input type="checkbox" data-syn-cat="word" checked> Wortvariante/)
  assert.match(page, /<span class="syn-swatch"><span class="var" data-state="proposed"><b>Aa<\/b><\/span> von Regel oder Modell vorgeschlagen<\/span>/)
  assert.match(page, /<span class="syn-keys" data-for="change">[\s\S]*?<span class="var" data-change="om">/)
  assert.match(page, /<span class="syn-keys" data-for="w1">[\s\S]*?weicht von A ab/)
  assert.match(page, /<span class="var"[^>]* data-change="sub"/)
})

test('the legend names only what the page has', async () => {
  const legend = (page: string) => /<p class="syn-legend">[^]*?<\/p>/.exec(page)![0]
  const plain = legend(synopsisPage(await synopsisOf(SOURCES('A', 'B'), [
    { cells: { A: ['vnd'], B: ['und'] }, relations: { 0: { type: 'orthographic' } } }])))
  assert.match(plain, /Typ bestätigt/)
  assert.doesNotMatch(plain, /vorgeschlagen|offen|kein Text|wiederholt|zur Zeile|zweifelhaft|verschoben/)
  const full = legend(synopsisPage((await load())[0]))
  assert.match(full, /kein Text[^]*wiederholt[^]*zur Zeile/)
  assert.doesNotMatch(full, /Typ bestätigt|verschoben/)
})

test('the register lists each set of readings once, the most frequent first', async () => {
  const [synopsis] = await load()
  assert.deepEqual(synopsis.groups.map((g) => [g.forms.join('|'), g.places.length]),
    // Equally frequent, so by their first reading: `auff` before `nimmermehr`.
    [['auff|auf', 1], ['nimmermehr|glaube', 1]])

  const page = synopsisPage(synopsis)
  assert.match(page, /<summary>Lesarten: 2 verschiedene an 2 Stellen<\/summary>/)
  assert.match(page, /<li data-cat="orthography" data-step="doubled letters" data-n="1"><b>auff<\/b>[\s\S]*?<b>auf<\/b>[\s\S]*?×1[\s\S]*?href="#seg-3"/)
})

test("a document's classifications reach the apparatus, a model's as provisional", async () => {
  const tokens = (...words: string[]) => words.flatMap((t, i) => (i ? [{ t: ' ' }, { t }] : [{ t }]))
  const doc = {
    format: 'alignment-json', format_version: '1.0', meta: {}, settings: { filters: [] },
    witnesses: [{ siglum: 'A', name: 'n7-A_1648', tokens: tokens('ein', 'figur', 'auff') },
      { siglum: 'B', name: 'n7-B_1653', tokens: tokens('ein', 'gestalt', 'auf') }],
    segments: [{
      id: 's1', number: 1, roles: {},
      cells: { A: { span: [0, 5] }, B: { span: [0, 5] } },
      columns: [
        { spans: { A: [0, 1], B: [0, 1] } },
        { spans: { A: [2, 3], B: [2, 3] }, relation: { type: 'lexical' } },
        { spans: { A: [4, 5], B: [4, 5] },
          relation: { type: 'spelling', by: 'model', model: 'm', confidence: 0.82, rationale: 'doubled f' } },
      ],
    }],
  }
  const dir = await mkdtemp(join(tmpdir(), 'doc-'))
  await writeFile(join(dir, 'n7.json'), JSON.stringify(doc), 'utf8')
  const [synopsis] = await loadSynopses(dir)

  assert.deepEqual(synopsis.segments[0].apparatus.map((e) => e.relation?.type), ['lexical', 'spelling'])
  const page = synopsisPage(synopsis)
  assert.match(page, /<span class="app-rel">Wortlaut<\/span>/) // a person's: the edition's judgement
  assert.match(page, /<span class="app-rel" data-by="model" title="Modell 82 %, nicht bestätigt · m · doubled f">Schreibung <small>Modell 82 %<\/small><\/span>/)
  // The reader can take the model's types back; the place says it is the model's.
  assert.match(page, /<input type="checkbox" data-syn-model checked> Modellvorschläge/)
  assert.match(page, /<span class="var" data-group="1-3" data-cat="orthography" data-by="model" data-state="proposed"/)
  // In the register too: without them the set moves to offen, whose fold is there, empty, to take it.
  assert.match(page, /<details class="syn-cat" data-cat="open" open>\s*<summary>offen <span class="count">0<\/span><\/summary>\s*<ol><\/ol>/)
  assert.match(page, /<li data-cat="orthography" data-by="model" data-n="1">/)
  assert.doesNotMatch(synopsisPage((await load())[0]), /data-syn-model/) // no model, no switch
})

const SOURCES = (...sigla: string[]) => Object.fromEntries(sigla.map((s) => [s, `tei/${s}.xml#n1`]))

async function synopsisOf(sources: Record<string, string>, rows: Row[]) {
  const dir = await mkdtemp(join(tmpdir(), 'categories-'))
  await writeFile(join(dir, 'n1.json'), JSON.stringify(alignment(sources, rows)), 'utf8')
  return (await loadSynopses(dir))[0]
}

test('additions and deletions follow the prints, by the default ones where they part', async () => {
  const synopsis = await synopsisOf(SOURCES('A', 'B', 'C', 'F42A'), [
    { cells: { A: ['eins', 'mehr'], B: ['eins', ''], C: ['eins', ''], F42A: ['eins', 'mehr'] } },
    { cells: { A: ['', 'zwei'], B: ['neu', 'zwei'], C: ['neu', 'zwei'], F42A: ['neu', 'zwei'] } },
    { cells: { A: ['drei', ''], B: ['drei', ''], C: ['drei', ''], F42A: ['drei', 'alt'] } },
  ])
  assert.deepEqual(synopsis.segments.map((s) => s.apparatus[0].category), ['deleted', 'added', 'deleted'])
})

test('an early single print counts by its year, not as the latest', async () => {
  const synopsis = await synopsisOf(SOURCES('A', 'B', 'C', 'E42A'), [
    { cells: { A: ['eins', ''], B: ['eins', ''], C: ['eins', ''], E42A: ['eins', 'alt'] } },
    { cells: { A: ['eins', 'neu'], B: ['eins', 'neu'], C: ['eins', 'neu'], E42A: ['eins', ''] } },
  ])
  assert.deepEqual(synopsis.segments.map((s) => s.apparatus[0].category), ['deleted', 'added'])
})

test('a witness without text in a row makes it a whole line more or less, and only the default prints start shown', async () => {
  const synopsis = await synopsisOf(SOURCES('A', 'B', 'D'), [
    { cells: { A: ['alt'], B: ['alt'], D: ['alt'] } },
    { cells: { A: ['nur'], B: null, D: null } },
    { cells: { A: null, B: ['neu'], D: ['neu'] } },
  ])
  assert.deepEqual(synopsis.segments.map((s) => s.line), [undefined, 'deleted', 'added'])
  const page = synopsisPage(synopsis)
  assert.match(page, /<li data-cat="deleted" data-apart="1-2 1-3">\s*Ganze Zeile: fehlt in <i data-w="2">B<\/i> <i data-w="3">D<\/i>/)
  assert.match(page, /data-syn-witness="1" checked> A/)
  assert.match(page, /data-syn-witness="3"> D/)
  assert.match(page, /data-syn-cat="word" checked>/)
  assert.doesNotMatch(page, /data-syn-cat="punctuation" checked>/)
})

test('where the default prints leave nothing to compare, every witness starts shown', async () => {
  const page = synopsisPage(await synopsisOf(SOURCES('C', 'D'), [{ cells: { C: ['a'], D: ['b'] } }]))
  assert.match(page, /data-syn-witness="2" checked> D/)
})

test('every relation type of the format has a category, and every setting names one', () => {
  for (const type of ['spelling', 'orthographic', 'punctuation', 'grammatical', 'lexical', 'transposition', 'repetition', 'uncertain', 'other']) {
    assert.ok(type in SETTINGS.types, type)
  }
  for (const c of [...Object.values(SETTINGS.types), ...SETTINGS.shown, ...SETTINGS.checkFirst]) assert.ok(c in SETTINGS.categories, c)
})

async function stacked(rows: Row[], stanzas?: Record<string, string>, moved?: object[]) {
  const dir = await mkdtemp(join(tmpdir(), 'stack-'))
  const docs = join(dir, 'docs')
  const imports = join(dir, 'lines')
  await mkdir(docs, { recursive: true })
  await mkdir(imports, { recursive: true })
  await writeFile(join(docs, 'n1.json'), JSON.stringify(alignment(SOURCES('A', 'B'), rows)), 'utf8')
  await writeFile(join(imports, 'n1-A.csv'), 'id,line,stanza\n' + Object.entries(stanzas ?? {}).map(([id, n]) => `${id},1,${n}`).join('\n'), 'utf8')
  const estimate = join(dir, 'estimate.json')
  await writeFile(estimate, JSON.stringify({ poems: { n1: { moved: moved ?? [] } } }), 'utf8')
  return (await loadSynopses(docs, imports, estimate))[0]
}

test('a stanza opens with a gap in that print only; without a line map there is none', async () => {
  const rows: Row[] = [1, 2].map((n) => ({ cells: { A: ['a'], B: ['a'] }, refs: { A: [`A-l${n}`], B: [`B-l${n}`] } }))
  const page = synopsisPage(await stacked(rows, { 'A-l1': '1', 'A-l2': '2' }))
  const strips = page.split('class="syn-strip"')
  assert.match(strips[1], /class="has" d="M0 0h1v2H0z"[^]*class="stanza" d="M0 1h1v0\.\d+H0z"/) // the cells run together, a gap on top
  assert.match(strips[2], /^[^]*?class="stanza" d=""/)
  assert.match(synopsisPage(await stacked(rows)).split('class="syn-strip"')[1], /class="stanza" d=""/)
})

test('a long poem stays at 120 columns, and a bin shows what departs in any of its rows', async () => {
  const rows: Row[] = Array.from({ length: 300 }, (_, i) => ({ cells: { A: [i === 5 ? 'x' : 'a'], B: ['a'] } }))
  const page = synopsisPage(await stacked(rows))
  assert.match(page, /viewBox="0 0 120 1"/)
  assert.match(page.split('class="syn-strip"')[1], /<path data-cat="open" d="M0 2h1v1H0z"\/>/) // row 6 is in bin 2
  assert.match(page, /viewBox="0 0 1 300"/) // upright, every row: a screen's height tells more apart
})

test('a line estimate.py found moved has a colour of its own, and says where to', async () => {
  const rows: Row[] = [1, 2, 3].map(() => ({ cells: { A: ['a'], B: ['a'] } }))
  const page = synopsisPage(await stacked(rows, {}, [{ segment: 's1', siglum: 'B', like: 's3' }]))
  assert.match(page, /class="moved" d="M0 0h1v1H0z"><title>Segment 1: steht wohl anders, vgl\. Segment 3<\/title><\/path>/)
})

test('the colours come with the page, from the settings', async () => {
  const page = synopsisPage((await load())[0])
  assert.match(page, /<style>\[data-cat="added"\]\{--hue:78 121 167\}/)
  for (const c of CATEGORIES) assert.match(SETTINGS.categories[c].colour, /^#[0-9a-f]{6}$/)
})

test('what is changed rarely stands apart, with the legend', async () => {
  const page = synopsisPage((await load())[0])
  const options = page.slice(page.indexOf('<div class="syn-options">'), page.indexOf('</details>', page.indexOf('syn-options')))
  for (const control of ['data-syn-ignore', 'data-syn="colour"', 'data-syn="apparatus"', 'syn-legend']) assert.ok(options.includes(control), control)
  for (const control of ['data-syn-cat', 'data-syn-witness', 'data-syn="varying"']) assert.ok(!options.includes(control), control)
})

test('a run of lines a witness lacks is one band, said once', async () => {
  const synopsis = await synopsisOf(SOURCES('A', 'B'), [
    { cells: { A: ['eins'], B: ['eins'] } },
    { cells: { A: null, B: ['zwei'] } },
    { cells: { A: null, B: ['drei'] } },
    { cells: { A: null, B: ['vier'] } },
    { cells: { A: ['fünf'], B: ['fünf'] } },
  ])
  const page = synopsisPage(synopsis)
  assert.match(page, /<td class="gap more" data-w="1" title="fehlt in A"><span class="gap-label">fehlt · 3 Zeilen<\/span><\/td>/)
  assert.match(page, /<td class="gap cont more" data-w="1" title="fehlt in A"><\/td>/)
  assert.match(page, /<td class="gap cont" data-w="1" title="fehlt in A"><\/td>/)
  assert.match(page, /3 ganze Zeilen \(2–4\): fehlt in <i data-w="1">A<\/i>/)
  // The others still count, but are not said again.
  assert.equal((page.match(/<li data-cat="added"[^>]* class="cont">/g) ?? []).length, 2)
})

test('on a phone the controls fold under Ansicht, the strips stay above, and each cell names its witness', async () => {
  const page = synopsisPage((await load())[0])
  const view = page.slice(page.indexOf('<details class="syn-view" open data-syn-view>'), page.indexOf('</form>'))
  assert.match(view, /^<details class="syn-view" open data-syn-view>\s*<summary>Ansicht<\/summary>/)
  for (const control of ['data-syn-cat', 'data-syn-witness', 'syn-options']) assert.ok(view.includes(control), control)
  assert.ok(page.indexOf('class="syn-glance"') < page.indexOf('class="syn-view"'))
  assert.match(page, /\.synopsis \[data-w="1"\]\{--siglum:"A"\}[^]*\.synopsis \[data-w="2"\]\{--siglum:"F42A"\}/)
})

test('the same readings are an addition here and a deletion there: a set of its own each, every place counted', async () => {
  const synopsis = await synopsisOf(SOURCES('A', 'B'), [
    { cells: { A: ['in', '', 'x', ''], B: ['', 'in', 'x', 'in'] } },
    { cells: { A: ['x', ''], B: ['x', 'in'] } },
  ])
  assert.deepEqual(synopsis.groups.map((g) => [g.category, g.count, g.places]), [['added', 3, [1, 2]], ['deleted', 1, [1]]])
})

test('any number of witnesses can be hidden or compared against: the page brings the rules', async () => {
  const sigla = ['A', 'B', 'C', 'D', 'E1', 'E2', 'E3', 'E4']
  const page = synopsisPage(await synopsisOf(SOURCES(...sigla), [{ cells: Object.fromEntries(sigla.map((s) => [s, [s]])) }]))
  assert.match(page, /\[data-hide~="8"\] \[data-w="8"\]\{display:none\}\[data-colour="w8"\] tr:not/)
  assert.match(page, /\.synopsis \[data-w="8"\]\{--siglum:"E4"\}/)
})

/** The script's functions, without a page; what they return comes from another realm, so it is copied. */
const script = createContext({})
runInContext(readFileSync(new URL('../assets/synopsis.js', import.meta.url), 'utf8') +
  ';this.api = { judged, isOn, perCategory, perPair, signs, nextRow, summary, departing, cells }', script)
const api = Object.fromEntries(Object.entries(script.api as Record<string, Function>)
  .map(([name, run]) => [name, (...args: unknown[]) => structuredClone(run(...args))]))

test('a place shows while its category is chosen, its step counts, and two witnesses shown read otherwise', () => {
  const place = { cat: 'word', step: 'case', apart: ['1-4', '2-4'] }
  const choice = { cats: ['word'], steps: [] as string[], shown: ['1', '2', '4'] }
  assert.equal(api.isOn(place, choice), true)
  assert.equal(api.isOn(place, { ...choice, shown: ['1', '2'] }), false) // only the hidden one departs
  assert.equal(api.isOn(place, { ...choice, steps: ['case'] }), false)
  assert.equal(api.isOn(place, { ...choice, cats: ['open'] }), false)
  // The chips count what is left of a category, chosen or not; the pairs, every witness.
  assert.deepEqual(api.perCategory([place, place], { ...choice, cats: [] }), { word: 2 })
  const built = { ...place, settled: {}, own: place }
  assert.deepEqual(api.perPair([built], { ...choice, shown: [] }, {}), { '1-4': 1, '2-4': 1 })
})

test('what a place is follows the witnesses shown: where rules settle every pair left, the deepest step', () => {
  const [own, u, spelt] = [{ cat: 'word' }, { cat: 'orthography', step: 'u/v, i/j' }, { cat: 'orthography', step: 'spelling variants' }]
  const cascade = { 7: u, 9: spelt }
  // vertrawe | vertraue | vertraw | glaube nicht
  const place = { apart: ['1-2', '1-3', '2-3', '1-4', '2-4', '3-4'], settled: { '1-2': 7, '1-3': 9, '2-3': 9 }, own }
  assert.deepEqual(api.judged(place, ['1', '2', '3', '4'], cascade), own)
  assert.deepEqual(api.judged(place, ['1', '2'], cascade), u)
  assert.deepEqual(api.judged(place, ['1', '2', '3'], cascade), spelt)
  assert.deepEqual(api.judged(place, ['1'], cascade), own) // nothing parts
  // In the table of pairs each pair is judged alone.
  assert.deepEqual(api.perPair([place], { cats: ['word'], steps: [] }, cascade), { '1-4': 1, '2-4': 1, '3-4': 1 })
  assert.deepEqual(api.perPair([place], { cats: ['orthography'], steps: ['u/v, i/j'] }, cascade), { '1-3': 1, '2-3': 1 })
})

test('the page carries the pairs a rule settles, by the depth of its step, and counts them so', async () => {
  const doc = alignment(SOURCES('A', 'B', 'F'), [{ cells: { A: ['vertrawe'], B: ['vertraue'], F: ['glaube'] },
    relations: { 0: { type: 'lexical', by: 'model', model: 'm' } } }])
  Object.assign(doc.segments[0].columns[0], { ext: { simler: { settled: [['A', 'B', 'spelling variants']] } } })
  const dir = await mkdtemp(join(tmpdir(), 'settled-'))
  await writeFile(join(dir, 'n1.json'), JSON.stringify(doc), 'utf8')
  const page = synopsisPage((await loadSynopses(dir))[0])
  const depth = STEPS.indexOf('spelling variants') + 1
  assert.match(page, new RegExp(`data-apart="1-2 1-3 2-3" data-settled="1-2:${depth}"`))
  assert.match(page, new RegExp(`data-syn-ignore="spelling variants" data-depth="${depth}"`))
  assert.match(page, /title="A gegen B: 0 Stellen">0</)
  assert.match(page, /title="A gegen F: 1 Stellen">1</)
})

test('the apparatus keeps the readings of the witnesses shown, the first as the lemma', () => {
  const readings = [['1'], ['2', '3'], ['4']]
  assert.deepEqual(api.signs(readings, ['1', '2', '3', '4']), [' ]', ';', ''])
  assert.deepEqual(api.signs(readings, ['1', '3']), [' ]', '', null])
  assert.deepEqual(api.signs(readings, ['2', '4']), [null, ' ]', ''])
})

test('a strip is painted where its print departs from most of those shown, neighbouring rows as one', () => {
  const readings = [['1', '2'], ['3'], ['4']]
  assert.deepEqual(api.departing(readings, ['1', '2', '3', '4']), ['3', '4'])
  assert.deepEqual(api.departing(readings, ['1', '3']), ['1', '3']) // no majority
  assert.equal(api.cells([0, 1, 1, 4]), 'M0 0h1v2H0zM0 4h1v1H0z')
  assert.equal(api.cells([]), '')
})

test('n and p go on from the row a link points at, one that agrees too, and round the end', () => {
  const rows = [2, 5, 9]
  assert.deepEqual([[-1, 1], [5, 1], [6, 1], [9, 1], [6, -1], [2, -1], [-1, -1]].map(([at, by]) => api.nextRow(rows, at, by)), [2, 9, 9, 2, 5, 9, 9])
  assert.equal(api.nextRow([], -1, 1), undefined)
  assert.equal(api.summary(1, 13, ['A', 'B']), '1 von 13 Segmenten weicht ab (A, B)')
})
