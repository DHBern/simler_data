/**
 * The HTML shell around a rendered text.
 */

import type { Entity } from './entities'

import { imageBase, imageUrl } from './iiif'
import type { Odd, RenderedNote, View } from 'tei-odd-interpreter'

type Availability = Odd['availability']

/** One rendered document, as `build.ts` hands it over. */
export interface PreviewDoc {
  /** Source file name, e.g. `A_1648.xml`. */
  file: string
  /** Output file name, e.g. `A_1648.html`. */
  out: string
  /** The title the ODD's `page` model gives, or the file name. */
  title: string
  /** The language the `page` model gives, as a BCP 47 tag; `de` where it gives none. */
  lang: string
  /** The credit the `page` model gives, for the footer. */
  credit?: string
  html: string
  /** The same text as plain characters — what `build.ts` feeds to Pagefind. */
  text: string
  notes: Omit<RenderedNote, 'hast'>[]
  /** `pb/@facs` in reading order: the extent of the document, and its facsimiles. */
  pages: string[]
  /** IIIF image root from the header, or null where the document names none. */
  facsRoot: string | null
  /** The register entries this document names, keyed by `rs/@key`. */
  entities: Record<string, Entity & { count: number }>
  /** Where the poems and pages stand in the source, for the links into the source view. */
  source?: SourceLines
  /** What an editor should look at: unmapped elements, ids, register keys. */
  warnings: Warning[]
  /** Why the file would not parse, where it would not: the page then has no text. */
  malformed?: string
}

/** A finding about a document, as the pages say it, and the lines of the source it occurs at, in order. */
export interface Warning { text: string, lines?: number[] }

/** First and last line of each poem (by id) and page (by `data-page`) in the source file. */
export interface SourceLines {
  file: string
  ids: Record<string, [number, number]>
  pages: Record<string, [number, number]>
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Escape text and attribute values alike. */
export const esc = (value: string): string => value.replace(/[&<>"']/g, (c) => ESCAPES[c])

/**
 * The controls that are the preview's own, not the ODD's: what to show of the
 * apparatus, and how to read. The views come before them, from the ODD.
 *
 * Two values make a checkbox (off, on), more a slider; `auto` makes an icon button
 * whose value, while unset, that media query decides.
 */
interface Switch { attr: string, label: string, values: string[], title?: string, auto?: string, view?: boolean }
const CONTROLS: Switch[] = [
  { attr: 'notes', label: 'Anmerkungen', values: ['off', 'quiet'] },
  { attr: 'size', label: 'Schrift', values: ['s', 'm', 'l', 'xl'] },
  { attr: 'mode', label: 'Dunkler Modus', values: ['light', 'dark'], auto: '(prefers-color-scheme: dark)' },
]

/** A view of the ODD is a switch that is off to begin with; its CSS keys on the box as well. */
const viewSwitch = ({ output, label, title }: View): Switch =>
  ({ attr: output, label, title, values: ['off', 'on'], view: true })

/**
 * Written onto `<html>`, so a preview is correct before any script runs.
 *
 * The print is the default, not the reading text: this is a proofing tool, and
 * what an editor compares against the facsimile is what the print says.
 */
const defaults = (views: View[]): Record<string, string> => ({
  ...Object.fromEntries(views.map((v) => [v.output, 'off'])),
  notes: 'quiet',
  size: 'm',
})

function switches(views: View[]): string {
  const start = defaults(views)
  return [...views.map(viewSwitch), ...CONTROLS].map(({ attr, label, values, title, auto, view }) => {
    const at = Math.max(0, values.indexOf(start[attr]))
    const data = `data-switch="${attr}" data-values="${values.join(' ')}"`
    const tip = title ? ` title="${esc(title)}"` : ''
    if (auto) {
      return `<button type="button" class="icon-btn" ${data} data-auto="${esc(auto)}" aria-pressed="false"
        aria-label="${esc(label)}" title="${esc(label)}"></button>`
    }
    if (values.length > 2) {
      return `<label class="ctrl"${tip}>${esc(label)}
        <input type="range" min="0" max="${values.length - 1}" value="${at}" ${data}></label>`
    }
    // The id is what the view's CSS looks for, so a view still switches with no script.
    const id = view ? ` id="view-${attr}"` : ''
    return `<label class="ctrl"${tip}><input type="checkbox"${id} ${data}${at ? ' checked' : ''}> ${esc(label)}</label>`
  }).join('')
}

function head(title: string, styles = ''): string {
  return `<meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${esc(title)} · Simler-Vorschau</title>
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400..700;1,400..700&family=Inter:wght@400..600&display=swap">
  <link rel="stylesheet" href="assets/preview.css">${styles}`
}

/**
 * Where the library itself shows a scan, for the link out. e-rara and
 * e-manuscripta run the same software and share the path; anything else gets no
 * link rather than a guessed one.
 */
function libraryRoot(root: string): string | null {
  const host = /^https?:\/\/[^/]*(?:e-rara|e-manuscripta)\.ch/i.exec(root)
  return host ? `${host[0]}/zuz/content/zoom` : null
}

/** The corpus pages, for the bar; the page we are on is marked. */
const NAV = [['index.html', 'Übersicht'], ['search.html', 'Suche'],
  ['varianten.html', 'Varianten'], ['gedichte.html', 'Gedichte'], ['findings.html', 'Hinweise']]
const nav = (here = ''): string => NAV.map(([href, text]) =>
  `<a class="bar-home" href="${href}"${href === here ? ' aria-current="page"' : ''}>${text}</a>`).join('\n    ')

/** What the apparatus calls a place; one it has no name for keeps the ODD's. */
const PLACES: Record<string, string> = { overview: 'Überblickskommentar' }

/**
 * The apparatus: the notes that go to the end, numbered, and every other place in a box
 * of its own — a place the ODD invents must not swallow the text.
 */
function endnotes(notes: Omit<RenderedNote, 'hast'>[]): string {
  const anchored = notes.filter((n) => n.place === 'end')
  const elsewhere = notes.filter((n) => n.place !== 'end')

  const aside = [...new Set(elsewhere.map((n) => n.place))].map((place) => {
    const label = PLACES[place] ?? place
    return `<aside class="overview" data-place="${esc(place)}" aria-label="${esc(label)}">
      <span class="ui-label">${esc(label)}</span>
      ${elsewhere.filter((n) => n.place === place).map((n) => `<div>${n.html}</div>`).join('')}
    </aside>`
  }).join('')

  const items = anchored.map((n) => `<li class="endnote" id="${n.id}" role="doc-endnote">
          <a class="endnote-back" href="#ref-${n.id}" aria-label="Zurück zu Anmerkung ${n.number} im Text">${n.number}</a>
          <div class="endnote-body">${n.html}</div>
        </li>`).join('')

  const list = anchored.length === 0 ? '' : `<section class="endnotes" aria-labelledby="endnotes-heading">
      <h2 class="ui-label" id="endnotes-heading">Anmerkungen</h2>
      <ol>${items}</ol>
    </section>`

  return aside + list
}

/**
 * Where the hits are, for a page opened from a search result.
 *
 * Above the text, never over it: it says which hit the reader is on, moves
 * between them, and takes the marking away again. `assets/search.js` fills it
 * in; without `?q=` it stays hidden.
 */
const HIT_BANNER = `<div class="hits no-print" data-hits hidden>
      <span data-hits-text></span>
      <span data-hits-nav hidden>
        <button type="button" class="btn" data-hits-step="-1" aria-label="Vorheriger Treffer">↑</button>
        <button type="button" class="btn" data-hits-step="1" aria-label="Nächster Treffer">↓</button>
      </span>
      <button type="button" class="btn" data-hits-clear>Hervorhebung aufheben</button>
    </div>`

/**
 * The entity card — the same panel idiom as the note tooltip, one gesture.
 *
 * It holds no data: `assets/preview.js` fills it from the JSON island below,
 * keyed by the `data-key` the ODD's model gives. No link into a register — the
 * preview has none — so the trigger stays a plain `<span>`.
 */
const ENTITY_CARD = `<aside id="entity-card" class="popover-panel no-print" popover="auto" tabindex="-1"
    aria-labelledby="entity-card-label">
    <div class="popover-head">
      <span>
        <p class="ui-label" data-card-kind></p>
        <p class="card-label" id="entity-card-label" data-card-label></p>
      </span>
      <button type="button" class="popover-close" data-popover-close aria-label="Karte schliessen"
        title="Schliessen (Esc)">×</button>
    </div>
    <div class="popover-body">
      <p data-card-detail></p>
      <p class="card-note" data-card-note></p>
      <p class="card-meta" data-card-meta></p>
    </div>
  </aside>`

/**
 * Data for one of the page's islands.
 *
 * `JSON.stringify` leaves `<` alone, so a value containing `</script>` would end
 * the block and inject the rest as markup. Escaping the three characters that
 * can start a tag closes that off; JSON string escapes are transparent to
 * `JSON.parse`.
 */
const island = (name: string, value: unknown): string =>
  `<script type="application/json" data-${name}>` +
  JSON.stringify(value).replace(/[<>&]/g, (c) => '\\u00' + c.charCodeAt(0).toString(16)) +
  `</script>`

/**
 * The card and its data. `data-entity-data`, not `data-entities`: the latter is
 * the Entitäten switch on `<html>`, which `querySelector` would find first.
 */
function entityData(doc: PreviewDoc): string {
  if (!Object.keys(doc.entities).length) return ''
  return `${island('entity-data', doc.entities)}
  ${ENTITY_CARD}`
}

/**
 * The drawer beside the text: closed, a rail with the arrow that opens it;
 * open, the page image or the XML, resizable at its left edge.
 *
 * The `<img>` is the baseline — one IIIF JPEG, right without any script, and
 * not loaded while the drawer is closed, so it costs e-rara nothing. The XML
 * comes only when its view first opens. `assets/facsimile.js` opens and sizes
 * the drawer, upgrades the image to OpenSeadragon, draws the XML, and keeps both
 * at the place the reader has scrolled to. The facsimile needs a IIIF manifest
 * in the header, the XML the source lines.
 */
function drawer(doc: PreviewDoc): string {
  const facs = !!doc.facsRoot && doc.pages.length > 0
  if (!facs && !doc.source) return ''
  const name = !doc.source ? 'Faksimile' : facs ? 'Faksimile und XML' : 'XML'
  const lib = facs ? libraryRoot(doc.facsRoot!) : null
  const tool = (id: string, label: string, glyph: string) =>
    `<button type="button" class="btn" id="${id}" aria-label="${esc(label)}">${glyph}</button>`
  const paging = doc.pages.length > 1
    ? tool('osd-prev', 'Vorherige Seite', '\u2039') + tool('osd-next', 'Nächste Seite', '\u203a')
    : ''
  const toggle = (to: 'on' | 'off', label: string, cls: string) =>
    `<button type="button" class="${cls}" data-facs-toggle="${to}" aria-controls="facsimile"
      aria-expanded="${to === 'off'}" aria-label="${label}" title="${label}"></button>`
  const show = (to: string, label: string) =>
    `<button type="button" class="btn" data-facs-show="${to}" aria-pressed="${to === 'facs'}">${label}</button>`
  const sourcePage = doc.source && `source.html?${encodeURIComponent(doc.source.file)}`

  return `<aside id="facsimile" class="facsimile no-print" aria-label="${name}">
    ${toggle('on', `${name} einblenden`, 'icon-btn facs-toggle facs-open')}
    <div class="facs-resize" data-facs-resize role="separator" aria-orientation="vertical"
      aria-label="Breite der Seitenleiste" tabindex="0"></div>
    <p class="facs-caption">
      ${toggle('off', `${name} ausblenden`, 'icon-btn facs-toggle')}
      ${facs && doc.source ? `<span class="facs-views" role="group" aria-label="Ansicht">${show('facs', 'Faksimile')}${show('xml', 'XML')}</span>` : ''}
      ${facs ? `<span class="facs-only" data-facs-label>Bild 1 von ${doc.pages.length}</span>` : ''}
      ${lib ? `<a class="facs-only" data-facs-link target="_blank" rel="noreferrer"
        href="${esc(lib)}/${encodeURIComponent(doc.pages[0])}">Digitalisat ↗</a>` : ''}
      ${sourcePage ? `<span class="xml-only" data-xml-label>${esc(doc.source!.file)}</span>
      <a class="xml-only" data-xml-link target="simler-source" href="${esc(sourcePage)}">Quelltext ↗</a>` : ''}
    </p>
    ${facs ? `<div class="facs-frame facs-only">
      <img class="facs-image" data-facs-image loading="lazy" alt="Faksimile der aufgeschlagenen Seite"
        src="${esc(imageUrl(imageBase(doc.facsRoot!, doc.pages[0])))}">
      <div class="osd-mount" data-facs-mount></div>
      <div class="facs-tools" data-facs-tools hidden>
        ${tool('osd-zoom-in', 'Vergrössern', '+')}
        ${tool('osd-zoom-out', 'Verkleinern', '\u2212')}
        ${tool('osd-home', 'Ganze Seite', '\u2921')}
        ${tool('osd-full', 'Vollbild', '\u26f6')}
        ${paging}
      </div>
    </div>
    ${island('facs-data', { root: doc.facsRoot, pages: doc.pages, library: lib })}` : ''}
    ${doc.source ? '<div class="xml-frame xml-only" data-xml-frame><div class="source" data-xml-view></div></div>' : ''}
  </aside>`
}

/** The anchored note panel — markup only; `assets/preview.js` drives it. */
const NOTE_POPOVER = `<aside id="note-popover" class="popover-panel no-print" popover="auto" tabindex="-1"
    role="note" aria-labelledby="note-popover-title">
    <div class="popover-head">
      <p class="ui-label" id="note-popover-title" data-note-title>Anmerkung</p>
      <span class="popover-actions">
        <button type="button" class="popover-close" data-note-step="-1" aria-label="Vorherige Anmerkung">‹</button>
        <button type="button" class="popover-close" data-note-step="1" aria-label="Nächste Anmerkung">›</button>
        <button type="button" class="popover-close" data-popover-close aria-label="Anmerkung schliessen" title="Schliessen (Esc)">×</button>
      </span>
    </div>
    <div class="popover-body" data-note-body></div>
    <p class="popover-foot"><a class="btn" href="#" data-note-jump>Im Apparat anzeigen ↓</a></p>
  </aside>`

/** The ODD's terms, which the pages generated from it carry; a document's own credit takes their place. */
function terms(availability?: Availability, credit?: string): string {
  if (credit) return `<footer class="terms">${esc(credit)}</footer>`
  if (!availability) return ''
  const { text, licence } = availability
  return `<footer class="terms">${esc(text)}${licence ? ` <a href="${esc(licence)}" rel="license">${esc(licence)}</a>` : ''}</footer>`
}

export function documentPage(doc: PreviewDoc, views: View[], availability?: Availability,
                             synopses: Record<string, string> = {}): string {
  const side = drawer(doc)
  // Open on the facsimile where there is one; the XML alone waits to be asked for.
  const facs = doc.pages.length > 0 && !!doc.facsRoot
  const attrs = Object.entries({ ...defaults(views), ...(side && { facs: facs ? 'on' : 'off', 'facs-view': facs ? 'facs' : 'xml' }) })
    .map(([k, v]) => `data-${k}="${v}"`).join(' ')
  return `<!doctype html>
<html lang="${esc(doc.lang)}" ${attrs}>
<head>
  ${head(doc.title)}
</head>
<body>
  <div class="topbar no-print">
    <header class="bar">
      ${nav()}
      <span class="bar-title" title="${esc(doc.file)}">${esc(doc.title)}</span>
      <div class="bar-controls">${switches(views)}</div>
    </header>
    ${HIT_BANNER}
  </div>
  <main id="main">
    <h1 class="doc-title">${esc(doc.title)}</h1>
    ${doc.malformed ? malformedNotice(doc.malformed) : doc.html}
    ${endnotes(doc.notes)}
    ${terms(availability, doc.credit)}
  </main>
  ${NOTE_POPOVER}
  ${entityData(doc)}
  ${Object.keys(synopses).length ? island('synopses', synopses) : ''}${doc.source ? island('source', doc.source) : ''}
  ${side}
  <script src="assets/store.js"></script>
  <script src="assets/preview.js"></script>
  ${side ? `${doc.source ? '<script src="assets/source.js"></script>' : ''}<script src="assets/facsimile.js"></script>` : ''}
  <script type="module" src="assets/search.js"></script>
</body>
</html>
`
}

const MALFORMED_FLAG = '<span class="flag flag-error" title="XML nicht wohlgeformt">XML</span>'

/** A document without text is not empty or untranscribed here, but unreadable. */
function malformedNotice(message: string): string {
  return `<div class="malformed">
      <p>${MALFORMED_FLAG} Die Datei ist nicht wohlgeformt und wurde nicht gerendert.</p>
      <pre>${esc(message)}</pre>
    </div>`
}

/** `blob`: where GitHub shows the source files, or null. */
export function indexPage(docs: PreviewDoc[], source: string, blob: string | null, availability?: Availability): string {
  const rows = docs.map((doc) => `<tr>
          <td><a href="${esc(encodeURI(doc.out))}">${esc(doc.title)}</a></td>
          <td class="num">${doc.pages.length || ''}</td>
          <td class="num">${doc.notes.length || ''}</td>
          <td class="num">${doc.malformed ? MALFORMED_FLAG
            : doc.warnings.length ? `<span class="flag">${doc.warnings.length}</span>` : ''}</td>
          <td class="file">${blob
            ? `<a href="${esc(blob)}/${encodeURIComponent(doc.file)}" target="_blank" rel="noreferrer">${esc(doc.file)}</a>`
            : esc(doc.file)}</td>
        </tr>`).join('')

  return corpusPage('index.html', `Übersicht · ${docs.length} Dokumente`, `
    <p class="lead">
      Automatisch aus <code>${esc(source)}</code> gerendert.
    </p>
    <table>
      <thead>
        <tr>
          <th>Dokument</th><th class="num">Seiten</th><th class="num">Anm.</th>
          <th class="num">Hinweise</th><th>Datei</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    ${terms(availability)}`)
}

/**
 * The search page. Static markup and one module; Pagefind is loaded on the
 * first query, not on first paint, so the index costs a reader who came here to
 * browse nothing.
 */
export function searchPage(docs: PreviewDoc[]): string {
  return corpusPage('search.html', 'Volltextsuche', `
    <form class="search-form" data-search-form role="search">
      <input type="search" name="q" placeholder="Wort oder Wendung" aria-label="Suchbegriff"
        autocomplete="off" spellcheck="false" autofocus>
      <button type="submit" class="btn">Suchen</button>
    </form>
    <p class="lead">
      ${docs.length} Dokumente, normalisiert durchsucht: <code>ſ</code> wie <code>s</code>,
      <code>ꝛ</code> wie <code>r</code>, der Virgel <code>/</code> als Wortgrenze; Umlaute und
      übergeschriebene Zeichen faltet Pagefind selbst. Ein Treffer führt in das Dokument und
      markiert dort die Stelle.
    </p>
    <p class="status" data-search-status aria-live="polite"></p>
    <ol class="results" data-search-results></ol>
    <noscript><p class="lead">Die Suche läuft im Browser und braucht JavaScript.</p></noscript>`,
    { script: '<script type="module" src="assets/search.js"></script>' })
}

/** `2× kind: a, b` → [`kind`, `2× a, b`]: what the finding is, and where it applies. */
function splitFinding(warning: string): [string, string] {
  const [, count, rest] = /^(?:(\d+)× )?([\s\S]*)$/.exec(warning)!
  const at = rest.indexOf(': ')
  const detail = [count && `${count}×`, at < 0 ? '' : rest.slice(at + 2)].filter(Boolean)
  return [at < 0 ? rest : rest.slice(0, at), detail.join(' ')]
}

/** A finding from elsewhere than the documents, ready to list: where it is, and what. */
export interface Finding { href: string, title: string, file: string, detail: string }

/**
 * Where a finding occurs: `A_1648.xml:260`, a link to that line, `href` giving its address; the
 * further places collapsed behind the first.
 */
function places(file: string, lines: number[] = [], href: (line: number) => string, target: string): string {
  const link = (line: number, label: string) => `<a href="${esc(href(line))}" target="${target}">${esc(label)}</a>`
  if (!lines.length) return esc(file)
  const first = link(lines[0], `${file}:${lines[0]}`)
  return lines.length === 1 ? first
    : `<details><summary>${first} und ${lines.length - 1} weitere</summary>${lines.slice(1).map((l) => link(l, `:${l}`)).join(' ')}</details>`
}

/**
 * Every finding in the corpus, grouped by kind and largest group first: a worklist, each place a link
 * into the source view, or for the ODD to its line on GitHub (`oddBlob`, where it is there).
 */
export function findingsPage(docs: PreviewDoc[], odd: Warning[], coverage: string[], typos: Finding[] = [],
                             oddBlob: string | null = null): string {
  const row = (doc: PreviewDoc, detail: string, lines?: number[]) => `<tr>
          <td><a href="${esc(encodeURI(doc.out))}">${esc(doc.title)}</a></td>
          <td class="file">${places(doc.file, lines, (l) => `source.html?${encodeURIComponent(doc.file)}#L${l}`, 'simler-source')}</td>
          <td>${esc(detail)}</td>
        </tr>`
  const groups = new Map<string, string[]>()
  for (const doc of docs) {
    for (const warning of doc.warnings) {
      const [kind, detail] = splitFinding(warning.text)
      if (!groups.has(kind)) groups.set(kind, [])
      groups.get(kind)!.push(row(doc, detail, warning.lines))
    }
  }
  const oddFile = oddBlob?.slice(oddBlob.lastIndexOf('/') + 1) ?? ''
  const group = (heading: string, rows: string[], flag = 'flag') => rows.length ? `<tbody>
      <tr class="group"><th colspan="3">${esc(heading)} <span class="${flag}">${rows.length}</span></th></tr>
      ${rows.join('')}
    </tbody>` : ''
  const aboutOdd = (heading: string, findings: Warning[]) =>
    group(heading, findings.map(({ text, lines }) => `<tr><td colspan="3">${esc(text)}${oddBlob && lines
      ? ` <span class="file">${places(oddFile, lines, (l) => `${oddBlob}#L${l}`, '_blank')}</span>` : ''}</td></tr>`))
  // A document that renders no text comes first, then the ODD, which affects every document. The
  // parser's message names the line.
  const malformed = docs.filter((doc) => doc.malformed).map((doc) => {
    const line = /\(line (\d+)/.exec(doc.malformed!)?.[1]
    return row(doc, doc.malformed!, line ? [Number(line)] : undefined)
  })
  const body = group('XML nicht wohlgeformt', malformed, 'flag flag-error')
    + aboutOdd('ODD', odd) + aboutOdd('ODD-Abdeckung', coverage.map((text) => ({ text })))
    // What the synopses show: a reading one letter off, the kind a transcriber of Fraktur misreads.
    + group('Mögliche Transkriptionsfehler (aus den Varianten)', typos.map((t) => `<tr>
          <td><a href="${esc(t.href)}">${esc(t.title)}</a></td><td class="file">${esc(t.file)}</td><td>${esc(t.detail)}</td>
        </tr>`)) + [...groups]
      .sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b, 'de'))
      .map(([kind, rows]) => group(kind, rows)).join('')
  const flagged = docs.filter((doc) => doc.malformed || doc.warnings.length).length

  return corpusPage('findings.html', 'Hinweise zur Kodierung', `
    <p class="lead">
      Was beim Rendern aufgefallen ist, ${flagged} von ${docs.length} Dokumenten, nach Art geordnet.
      Kein Ersatz für die Schema-Validierung.
    </p>
    ${body ? `<table>${body}</table>` : '<p class="lead">Keine Hinweise.</p>'}`)
}

/** The source view: `assets/source.js` draws the file the address names; `github` is where it is on GitHub. */
export const sourcePage = (github: string | null): string =>
  corpusPage('', 'Quelltext', `
    ${github ? `<p class="source-head no-print"><a data-source-github="${esc(github)}/" href="${esc(github)}">Auf GitHub</a></p>` : ''}
    <div class="source" id="source">Quelltext wird geladen …</div>`,
  { script: '<script src="assets/source.js"></script>' })

/** The frame the corpus pages share: bar, title, one column. */
export function corpusPage(here: string, title: string, main: string,
                           extra: { styles?: string, script?: string } = {}): string {
  return `<!doctype html>
<html lang="de" data-size="m">
<head>
  ${head(title, extra.styles ?? '')}
</head>
<body>
  <div class="topbar no-print"><header class="bar">
    ${nav(here)}
    <span class="bar-title">${esc(title)}</span>
  </header></div>
  <main id="main" class="index">${main}
  </main>
  ${extra.script ?? ''}
</body>
</html>
`
}
