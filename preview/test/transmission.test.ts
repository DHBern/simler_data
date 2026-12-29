/**
 * The page of the poems: a poem is its id with its parts folded in, the editions are lanes of their
 * own, every other witness is in the lane of the single prints. The charts are laid out by
 * `assets/transmission.js`, whose functions run here as they do in the browser.
 *
 *     node --import tsx --test test/transmission.test.ts
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'

import type { Synopsis } from '../alignments'
import type { PreviewDoc } from '../page'
import { transmission, transmissionPage } from '../transmission'

const doc = (file: string, ...ids: string[]): PreviewDoc => ({
  file, out: file.replace('.xml', '.html'), title: file, lang: 'de', html: '', text: '', notes: [], pages: [],
  facsRoot: null, entities: {}, warnings: [], source: { file, pages: {}, ids: Object.fromEntries(ids.map((id) => [id, [1, 1]])) },
})
const docs = [doc('A_1648.xml', 'i', 'n2'), doc('C_1663_Teil-1.xml', 'n2', 'n7_1'), doc('C_1663_Teil-2.xml', 'n7.b'), doc('EN58A.xml', 'n7')]

/** The script's layout, without a page; `poems(…)` reads the data a page would carry. */
const script = createContext({})
runInContext(readFileSync(new URL('../assets/transmission.js', import.meta.url), 'utf8'), script)
const poems = (...files: PreviewDoc[]) => JSON.parse(/<script type="application\/json" id="trm-data">(.*?)<\/script>/s.exec(transmissionPage(files, []))![1])
const layout = (data: { pos: Record<string, number> }[], editions: string[]) => {
  const g = script.grid(data, editions)
  for (const p of data) Object.assign(p, { moves: script.moves(p, editions, g.moved) })
  return { g }
}

test('poems are grouped by lane, parts folded in, the first place kept', () => {
  assert.deepEqual(transmission(docs).map((p) => [p.id, p.key, p.sigla]), [['n2', 'AC', ['A', 'C']], ['n7', 'CE', ['C', 'EN58A']]])
  assert.equal(transmission(docs)[1].at.C, 'C_1663_Teil-1.html#n7_1')
})

test('the page carries the poems as data, the controls, and the combinations without a script', () => {
  const page = transmissionPage(docs, [], new Map([['n7', 'Uber die Sonnenblum.']]))
  assert.match(page, /value="list" checked>.*value="bump">.*value="slope">/s)
  assert.match(page, /<option value="AD">A → D<\/option>/) // any two editions
  assert.match(page, /<noscript><table>.*<tr><td>C E<\/td>\s*<td class="num">1<\/td>/s)
  assert.match(page, /<a href="C_1663_Teil-1\.html#n7_1" title="n7 · Uber die Sonnenblum\. — C, EN58A">n7<\/a>/) // no synopsis: its first place
  const [, n7] = JSON.parse(/id="trm-data">(.*?)<\/script>/s.exec(page)![1])
  assert.deepEqual([n7.title, n7.pos, n7.aligned], ['Uber die Sonnenblum.', { C: 1 }, false])
})

test('a poem leads to its synopsis, one aligned in parts to the first of them', () => {
  const synopses = [{ id: 'n2', title: 'n2' }, { id: 'n2.a', title: 'Teil' }, { id: 'n7.1', title: 'Erster Teil' }, { id: 'n7.2', title: 'n7.2' }]
  const [n2, n7] = JSON.parse(/id="trm-data">(.*?)<\/script>/s.exec(transmissionPage(docs, synopses as Synopsis[]))![1])
  assert.deepEqual([n2.href, n2.title, n2.aligned], ['varianten-n2.html', '', true])
  assert.deepEqual([n7.href, n7.title, n7.aligned], ['varianten-n7.1.html', 'Erster Teil', true])
})

test('a poem that left its order is marked, with how far it moved; the others stay on their rows', () => {
  const data = poems(doc('B_1653.xml', 'n1', 'n2', 'n3'), doc('C_1663_dok.xml', 'n2', 'n3', 'n1'))
  const { g } = layout(data, ['B', 'C'])
  assert.deepEqual([...g.moved], ['n1C'])
  assert.deepEqual(data.find((p: { id: string }) => p.id === 'n1').moves, ['B 1 → C 3 (+2)'])
  const svg = script.bump(data, ['B', 'C'], g, new Set())
  assert.equal(svg.match(/class="moved"/g)?.length, 1)
  assert.match(svg, /<title>n2 — B, C<\/title><path d="M\d+ (\d+)C[\d.]+ \1 [\d.]+ \1 \d+ \1"/) // straight
  assert.match(script.row(data[0], ['B', 'C'], g.moved), /<i class="d">\+2<\/i>/) // Δ, with two editions
  assert.match(script.summary(data, ['B', 'C'], g.moved), /3 gemeinsam · 1 umgestellt in 1 Block · 0 neu · 0 entfallen/)
})

test('a run that nothing moves folds into one band, which names its range per edition', () => {
  const ids = ['n1', 'n2', 'n3', 'n4', 'n5'], data = poems(doc('B_1653.xml', ...ids), doc('C_1663_dok.xml', ...ids, 'n6'))
  const { g } = layout(data, ['B', 'C']), svg = script.bump(data, ['B', 'C'], g, new Set())
  assert.match(svg, /n1–n5<tspan> 5<\/tspan><\/text><text x="\d+" y="\d+">n1–n6<tspan> 6<\/tspan>/)
  assert.doesNotMatch(svg, /<g data-poem=/) // folded: no row of its own
  const open = script.bump(data, ['B', 'C'], g, new Set([2])) // any of its rows unfolds it
  assert.equal(open.match(/<g data-poem=/g)?.length, 6)
  assert.match(open, /data-band="0 6"[^>]* aria-expanded="true"/)
})

test('poems that moved together count as one block', () => {
  const data = poems(doc('B_1653.xml', 'n1', 'n2', 'n3', 'n4', 'n5'), doc('C_1663_dok.xml', 'n3', 'n4', 'n5', 'n2', 'n1'))
  assert.match(script.summary(data, ['B', 'C'], layout(data, ['B', 'C']).g.moved), /2 umgestellt in 1 Block/)
})

test('two editions are laid out on their own: a move between others is no move here', () => {
  const data = poems(doc('A_1648.xml', 'n1', 'n2'), doc('B_1653.xml', 'n2', 'n1'), doc('C_1663_dok.xml', 'n2', 'n1'))
  assert.equal(layout(data, ['B', 'C']).g.moved.size, 0)
  assert.equal(layout(data, ['A', 'C']).g.moved.size, 1)
})

test('the slopegraph with titles puts them on both sides for two editions', () => {
  const data = poems(doc('B_1653.xml', 'n7'), doc('C_1663_dok.xml', 'n7'))
  data[0].title = 'Uber die Sonnenblum.'
  const { g } = layout(data, ['B', 'C']), svg = script.slopegraph(data, ['B', 'C'], g, true, false)
  assert.match(svg, /<text class="t end"[^>]*><tspan>Uber die Sonnenblum\. <\/tspan>n7<\/text><text class="t"[^>]*>n7<tspan> Uber die Sonnenblum\.<\/tspan>/)
})

test('the slopegraph stands on the row grid: an edition as tall as it has poems', () => {
  const data = poems(doc('B_1653.xml', 'n1', 'n2'), doc('C_1663_dok.xml', 'n2', 'n1', 'n3', 'n4'))
  const svg = script.slopegraph(data, ['B', 'C'], layout(data, ['B', 'C']).g, true, false)
  const heights = [...svg.matchAll(/<line [^>]*y1="([\d.]+)" y2="([\d.]+)"/g)].map((m) => Number(m[2]) - Number(m[1]))
  assert.deepEqual(heights, [11, 33]) // 2 rows, 4 rows
})

test('laying out the whole corpus for all four editions stays quick', () => {
  const editions = ['A', 'B', 'C', 'D'], ids = Array.from({ length: 260 }, (_, i) => `n${i + 1}`)
  const shuffled = (k: number) => ids.map((id, i) => [id, (i * k) % 97]).sort((a, b) => Number(a[1]) - Number(b[1])).map(([id]) => String(id))
  const data = poems(doc('A_1648.xml', ...ids.slice(0, 70)), doc('B_1653.xml', ...shuffled(7).slice(0, 130)), doc('C_1663_dok.xml', ...shuffled(13).slice(0, 230)), doc('D_1688.xml', ...ids))
  const start = performance.now()
  const { g } = layout(data, editions)
  script.summary(data, editions, g.moved)
  script.bump(data, editions, g, new Set(data.keys()))
  script.slopegraph(data, editions, g, true, false)
  assert.ok(performance.now() - start < 300, `${performance.now() - start} ms`)
})
