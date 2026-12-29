/**
 * `gedichte.html`: which witness carries which poem. A poem is a section id the ODD gives out (`n43`;
 * its parts `n43.b`, `n7_1` folded in); the editions are A–D, every other witness a single print, one
 * lane `E`. The page carries the poems as data; `assets/transmission.js` draws the list, the bump chart
 * and the slopegraph for the editions chosen. Without a script, a table of combinations stands in.
 */

import type { Synopsis } from './alignments'
import { corpusPage, esc, type PreviewDoc } from './page'
import { synopsisHref } from './synopsis'

const LANES = ['A', 'B', 'C', 'D', 'E']
const EDITIONS = LANES.slice(0, 4)
const NAMES: Record<string, string> = { E: 'Einzeldrucke (E)' }
/** The choices of editions: all four, or any two in order of time. */
const PAIRS = EDITIONS.flatMap((a, i) => EDITIONS.slice(i + 1).map((b) => a + b))

interface Poem { id: string; key: string; at: Record<string, string>; sigla: string[]; pos: Record<string, number> }

/**
 * Every poem, with the first place it stands in each lane and its position in each edition, sorted by
 * first lane, combination, number. An edition's order is that of its fullest file (`C_1663_dok` for C).
 */
export function transmission(docs: PreviewDoc[]): Poem[] {
  const poems = new Map<string, Poem>(), fullest: Record<string, string[]> = {}
  for (const doc of docs) {
    const siglum = /^([A-D])_\d{4}/.exec(doc.file)?.[1] ?? doc.file.replace(/\.xml$/i, '')
    const lane = siglum.length === 1 ? siglum : 'E', seq: string[] = []
    for (const id of Object.keys(doc.source?.ids ?? {})) {
      const poem = /^n\d+/.exec(id)?.[0]
      if (!poem) continue
      const p = poems.get(poem) ?? poems.set(poem, { id: poem, key: '', at: {}, sigla: [], pos: {} }).get(poem)!
      p.at[lane] ??= `${doc.out}#${id}`
      if (!p.sigla.includes(siglum)) p.sigla.push(siglum)
      if (!seq.includes(poem)) seq.push(poem)
    }
    if (lane !== 'E' && seq.length > (fullest[lane]?.length ?? 0)) fullest[lane] = seq
  }
  for (const [edition, seq] of Object.entries(fullest)) seq.forEach((id, i) => { poems.get(id)!.pos[edition] = i })
  const list = [...poems.values()]
  for (const p of list) p.key = LANES.filter((l) => p.at[l]).join('')
  const num = (p: Poem) => Number(p.id.slice(1))
  return list.sort((a, b) => a.key.localeCompare(b.key) || num(a) - num(b))
}

const radios = (name: string, options: string[][]) => options.map(([value, text], i) =>
  `<label class="ctrl"><input type="radio" name="${name}" value="${value}"${i ? '' : ' checked'}> ${text}</label>`).join('')
const check = (data: string, text: string) => `<label class="ctrl"><input type="checkbox" data-trm-${data}> ${text}</label>`

const ABOUT: Record<string, string> = {
  list: 'Die Zahlen geben die Stelle in jeder Ausgabe an (farbig: umgestellt), die ID führt zur Synopse (grau: noch keine).',
  bump: 'Jede Linie ist ein Gedicht, in der Farbe der Ausgabe, in der es zuerst steht: schräg heisst umgestellt, gestrichelt eine Ausgabe übersprungen; graue Streifen klappen auf.',
  slope: 'Alle Gedichte auf einen Blick, jedes eine Linie in der Farbe der Ausgabe, in der es zuerst steht: schräg heisst umgestellt.',
}

/** `heads`: a heading per poem, as the import found it (`alignment/import/index.csv`). */
export function transmissionPage(docs: PreviewDoc[], synopses: Synopsis[], heads = new Map<string, string>()): string {
  const poems = transmission(docs)
  // A poem aligned in parts (`n64.1`, `n64.2`) leads to the first of them.
  const synopsis = new Map(poems.map(({ id }) => [id,
    synopses.find((s) => s.id === id) ?? synopses.find((s) => /^n\d+/.exec(s.id)?.[0] === id)]))
  const data = poems.map(({ id, at, sigla, pos }) => {
    const s = synopsis.get(id)
    return { id, at, sigla, pos, title: heads.get(id) || (s && s.title !== s.id ? s.title : ''),
      href: s ? synopsisHref(s.id) : at[LANES.find((l) => at[l])!], aligned: Boolean(s) }
  })
  const counts = LANES.map((l) => `${NAMES[l] ?? l} ${poems.filter((p) => p.at[l]).length}`).join(' · ')
  const groups = new Map<string, typeof data>()
  poems.forEach((p, i) => groups.set(p.key, [...groups.get(p.key) ?? [], data[i]]))
  const rows = [...groups].map(([key, group]) => `<tr><td>${key.split('').join(' ')}</td>
        <td class="num">${group.length}</td><td class="trm-poems">${group.map((p) =>
          `<a href="${esc(p.href)}" title="${esc(`${p.id}${p.title ? ` · ${p.title}` : ''} — ${p.sigla.join(', ')}`)}">${p.id}</a>`).join(' ')}</td></tr>`).join('')
  const sorts = [['', 'Kombination'], ['n', 'Nummer'], ...EDITIONS.map((b) => [b, `Folge in ${b}`])]
  return corpusPage('gedichte.html', `Gedichte · ${poems.length}`, `
    <p class="lead">Welche Gedichte in welchen Ausgaben stehen: ${counts}.</p>
    <div class="trm" hidden>
      <p class="trm-switch no-print">${radios('trm-view', [['list', 'Liste'], ['bump', 'Folge'], ['slope', 'Lage']])}
        <label class="ctrl">Ausgaben <select data-trm-pair><option value="">alle</option>${
          PAIRS.map((p) => `<option value="${p}">${p[0]} → ${p[1]}</option>`).join('')}</select></label></p>
      <p class="trm-switch no-print" data-for="list"><label class="ctrl">Sortieren nach <select data-trm-sort>${
        sorts.map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}</select></label></p>
      <p class="trm-switch no-print" data-for="slope">${check('slope-moves', 'nur Umstellungen')}${check('slope-titles', 'mit Titeln')}</p>
      ${Object.entries(ABOUT).map(([view, text]) => `<p class="trm-about" data-for="${view}">${text}</p>`).join('')}
      <p class="trm-sum" data-trm-sum></p>
      <p class="trm-pin" data-trm-pin hidden></p>
      <div class="trm-scroll" data-trm-out></div>
    </div>
    <noscript><table><thead><tr><th>Ausgaben</th><th class="num">Anzahl</th><th>Gedichte</th></tr></thead>
      <tbody>${rows}</tbody></table></noscript>
    <script type="application/json" id="trm-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`,
    { styles: '<link rel="stylesheet" href="assets/transmission.css">', script: '<script src="assets/transmission.js"></script>' })
}
