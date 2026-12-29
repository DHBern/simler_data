/**
 * Render every TEI file in the corpus to a standalone HTML preview.
 *
 *     npm run build -- [--src <dir>] [--out <dir>] [name…]
 *
 * `name…` filters by substring, so proofing one text is
 * `npm run build -- A_1648` rather than a full corpus run.
 *
 * The rendering is not implemented here: the ODD (`schema/tei_simler.odd`)
 * defines it and `lib/` carries it out; this file feeds both and writes what
 * comes out, including the stylesheet the ODD compiles to.
 */

import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Element as HastElement, Root as HastRoot, RootContent } from 'hast'
import * as pagefind from 'pagefind'

import { normalizeForSearch } from './assets/normalize.js'

import { loadEntities, parseCsv, type Entity } from './entities'
import {
  coverage, createProcessor, idFindings, parse, readOdd, renderTei, type Decision, type Finding,
} from 'tei-odd-interpreter'
import { imageRoot } from './iiif'
import { inGerman } from './messages'
import { loadSynopses, numberLines } from './alignments'
import { documentPage, findingsPage, indexPage, searchPage, sourcePage, type PreviewDoc, type SourceLines, type Warning } from './page'
import { synopsesPage, synopsisHref, synopsisPage } from './synopsis'
import { transmissionPage } from './transmission'

type Processor = ReturnType<typeof createProcessor>

const here = dirname(fileURLToPath(import.meta.url))
/** The repository on GitHub, at the commit CI builds, else `main`. */
const BLOB = process.env.GITHUB_SHA
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/blob/${process.env.GITHUB_SHA}`
  : 'https://github.com/DHBern/simler_data/blob/main'
const ODD = resolve(here, '../schema/tei_simler.odd')
/** The alignments the synopsis pages are built from; absent until a poem is aligned. */
const ALIGNMENTS = resolve(here, '../alignment/documents')
/** Where each imported line stands in the print, written beside the import files. */
const LINES = resolve(here, '../alignment/import/lines')
/** Which rows are in doubt: `alignment/pipeline.py` measures it last. */
const ESTIMATE = resolve(here, '../alignment/estimate.json')
/** The import's worklist: every poem's id, with its heading. */
const INDEX = resolve(here, '../alignment/import/index.csv')

/** A repository path as the pages print it, whichever separator the OS uses. */
const posix = (path: string): string => path.split(sep).join('/')

interface Args {
  src: string
  out: string
  /** Substrings; a file is rendered when it matches any of them. Empty = all. */
  filters: string[]
  /** Also write what the ODD decided for every element, as data. */
  records: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    src: resolve(here, '../webdav/data/sources/tei'),
    out: resolve(here, 'dist'),
    filters: [],
    records: false,
  }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--src') args.src = resolve(argv[++i])
    else if (argv[i] === '--out') args.out = resolve(argv[++i])
    else if (argv[i] === '--records') args.records = true
    else args.filters.push(argv[i].toLowerCase())
  }
  return args
}

/**
 * The entities this document names, with how often — the card's own page data.
 * A key may list several entries (`person_012 person_310`): each counts.
 */
function entitiesIn(
  keys: string[],
  registers: Record<string, Entity>,
): { used: Record<string, Entity & { count: number }>; unknown: string[] } {
  const used: Record<string, Entity & { count: number }> = {}
  const unknown = new Set<string>()

  for (const key of keys.flatMap((list) => list.split(/\s+/))) {
    if (!key) continue
    if (used[key]) {
      used[key].count++
    } else if (registers[key]) {
      used[key] = { ...registers[key], count: 1 }
    } else {
      unknown.add(key)
    }
  }
  return { used, unknown: [...unknown].sort() }
}

/**
 * Where each poem (a `section` with an id) and each page (`data-page`) stands in the source, first
 * and last line: what the source view opens at. Read off the output, so the ODD decides what they are.
 */
function sourceLines(file: string, tree: HastRoot): SourceLines {
  const at: SourceLines = { file, ids: {}, pages: {} }
  const walk = (node: RootContent) => {
    if (node.type !== 'element') return
    const { position, properties: { id, 'data-page': page } } = node
    const lines: [number, number] | undefined = position && [position.start.line, position.end.line]
    if (lines && node.tagName === 'section' && typeof id === 'string') at.ids[id] ??= lines
    if (lines && page != null) at.pages[String(page)] ??= lines
    node.children.forEach(walk)
  }
  tree.children.forEach(walk)
  return at
}

/** The source lines of the rendered elements `test` picks, in document order. */
function linesWhere(tree: HastRoot, test: (element: HastElement) => boolean): number[] {
  const lines: number[] = []
  const walk = (node: RootContent) => {
    if (node.type !== 'element') return
    if (node.position && test(node)) lines.push(node.position.start.line)
    node.children.forEach(walk)
  }
  tree.children.forEach(walk)
  return lines
}

/** A finding as the pages say it, with its lines once each, in order. */
function say(text: string, lines: number[] = []): Warning {
  return lines.length ? { text, lines: [...new Set(lines)].sort((a, b) => a - b) } : { text }
}
const sayFinding = (finding: Finding) => say(inGerman(finding), finding.lines)

/** `A_1648.xml:260: …`, as editors and terminals link it, with how many places follow. */
const located = (file: string, { text, lines = [] }: Warning) =>
  `${file}${lines.length ? `:${lines[0]}` : ''}: ${text}${lines.length > 1 ? ` (+${lines.length - 1})` : ''}`

/** The header's language code as HTML wants it (`deu` is `de`), or undefined where it is none. */
function bcp47(code = ''): string | undefined {
  try { return Intl.getCanonicalLocales(code)[0] } catch { return undefined }
}

function render(
  file: string,
  xml: string,
  registers: Record<string, Entity>,
  processor: Processor,
  records: boolean,
): PreviewDoc & { decisions?: Decision } {
  const out = file.replace(/\.xml$/i, '.html')
  const base: PreviewDoc = {
    file, out, title: file, lang: 'de', html: '', text: '', notes: [],
    pages: [], facsRoot: null, entities: {}, warnings: [],
  }

  // A malformed file must not take the whole corpus run down with it: it gets a
  // page saying so, and fails the run once every other page is written.
  let tree
  try {
    tree = parse(xml)
  } catch (error) {
    // The parser's message names the position and the offending tag.
    return { ...base, malformed: (error as Error).message }
  }

  // Where title, language, credit, facsimile and entities come from is the ODD's `page` model.
  const result = renderTei(tree, processor, records)
  const { title = [], lang = [], credit = [], manifest = [], pages = [], entities: keys = [] } = result.page
  const entities = entitiesIn(keys, registers)
  const facsRoot = imageRoot(manifest[0])
  return {
    ...base,
    decisions: result.decisions,
    title: title[0] || file,
    lang: bcp47(lang[0]) ?? base.lang,
    credit: credit[0] || undefined,
    html: result.html,
    text: result.text,
    notes: result.notes.map(({ hast, ...note }) => note),
    pages,
    facsRoot,
    entities: entities.used,
    source: sourceLines(file, result.hast),
    // The preview's own findings find their lines in the output: the package marks an element without
    // a model, the ODD gives a reference its keys.
    warnings: [
      ...idFindings(tree).map(sayFinding),
      ...result.warnings.map(sayFinding),
      ...(result.unmapped.length
        ? [say(`Ohne Rendering-Regel, als Fliesstext ausgegeben: ${result.unmapped.join(', ')}`,
            linesWhere(result.hast, (e) => ([] as unknown[]).concat(e.properties.className).includes('tei-unmapped')))]
        : []),
      ...(entities.unknown.length
        ? [say(`rs/@key ohne Eintrag im Register: ${entities.unknown.join(', ')}`,
            linesWhere(result.hast, (e) => String(e.properties['data-key'] ?? '').split(/\s+/).some((k) => entities.unknown.includes(k))))]
        : []),
      ...(!facsRoot && pages.length
        ? [say('Kein <idno type="URLIIIF"> im Header — die Seite zeigt kein Faksimile')]
        : []),
    ],
  }
}

/**
 * The Pagefind index, built from the rendered text rather than by crawling the
 * pages.
 */
async function buildIndex(docs: PreviewDoc[], out: string) {
  const { index, errors } = await pagefind.createIndex({ forceLanguage: 'de' })
  if (!index) throw new Error(`Suchindex: ${errors.join(', ')}`)

  let indexed = 0
  for (const doc of docs) {
    const content = normalizeForSearch(doc.text)
    if (!content) continue // a document that failed to render has no words
    const { errors: addErrors } = await index.addCustomRecord({
      url: encodeURI(doc.out),
      content,
      language: 'de',
      meta: { title: doc.title, file: doc.file },
    })
    if (addErrors?.length) throw new Error(`Suchindex, ${doc.file}: ${addErrors.join(', ')}`)
    indexed++
  }

  const { errors: writeErrors } = await index.writeFiles({ outputPath: join(out, 'pagefind') })
  if (writeErrors?.length) throw new Error(`Suchindex schreiben: ${writeErrors.join(', ')}`)
  await pagefind.close()

  const words = docs.reduce((n, doc) => n + (doc.text ? doc.text.split(' ').length : 0), 0)
  console.log(`Suchindex: ${indexed} Dokumente, ~${words.toLocaleString('de-CH')} Wörter.`)
}

async function main() {
  const { src, out, filters, records } = parseArgs(process.argv.slice(2))

  const names = (await readdir(src))
    .filter((name) => name.toLowerCase().endsWith('.xml'))
    .filter((name) => !filters.length || filters.some((f) => name.toLowerCase().includes(f)))
    .sort((a, b) => a.localeCompare(b, 'de'))

  if (!names.length) throw new Error(`Keine passende TEI-Datei in ${src}`)

  await mkdir(out, { recursive: true })
  // A full run starts from an empty directory, so a renamed or deleted source
  // leaves no orphan behind. A filtered one must not: proofing one poem may not
  // delete the previews already sitting there.
  if (!filters.length) {
    for (const entry of await readdir(out)) await rm(join(out, entry), { recursive: true, force: true })
  }
  await cp(join(here, 'assets'), join(out, 'assets'), { recursive: true })
  // OpenSeadragon is a plain browser build, vendored rather than bundled: the
  // facsimile panel loads it on demand and nothing else needs it.
  await mkdir(join(out, 'assets', 'vendor'), { recursive: true })
  await cp(
    resolve(here, 'node_modules/openseadragon/build/openseadragon/openseadragon.min.js'),
    join(out, 'assets', 'vendor', 'openseadragon.min.js'),
  )
  await writeFile(join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n')

  const registers = await loadEntities(resolve(here, '../gsheet/csv'))
  if (!Object.keys(registers).length) {
    console.warn('  Keine Registerdaten in gsheet/csv — Entitäten bleiben ohne Karte.')
  }

  const odd = readOdd(await readFile(ODD, 'utf8'), {
    tokensCss: await readFile(join(here, 'assets', 'tokens.css'), 'utf8'),
    // The editors also want to hear of values outside a list that only suggests them.
    checkedValueLists: ['closed', 'semi'],
  })
  await writeFile(join(out, 'assets', 'odd.css'), odd.css)
  const processor = createProcessor(odd)

  if (records) await mkdir(join(out, 'records'), { recursive: true })

  const [cols = [], ...poems] = parseCsv(await readFile(INDEX, 'utf8').catch(() => ''))
  const heads = new Map(poems.map((row) => [row[cols.indexOf('id')], row[cols.indexOf('head')]]))
  const synopses = await loadSynopses(ALIGNMENTS, LINES, ESTIMATE, heads)
  const aligned = synopses.map((synopsis) => synopsis.id)

  const docs: PreviewDoc[] = []
  await mkdir(join(out, 'sources'), { recursive: true })
  for (const name of names) {
    const xml = await readFile(join(src, name), 'utf8')
    // The source for the source view, as a script: it loads from `file://` too, where a fetch is refused.
    await writeFile(join(out, 'sources', `${name}.js`), `previewSource(${JSON.stringify(xml)})\n`)
    // The decisions are written and dropped; keeping 74 of these trees is not worth the memory.
    const { decisions, ...doc } = render(name, xml, registers, processor, records)
    // Only the poems standing in this document, so the page carries no list of the rest.
    const here = aligned.filter((id) => doc.html.includes(`id="${id}"`))
    if (here.length) doc.html = numberLines(doc.html, new Set(here))
    await writeFile(join(out, doc.out), documentPage(doc, odd.views, odd.availability,
      Object.fromEntries(here.map((id) => [id, synopsisHref(id)]))))
    if (decisions) {
      const json = JSON.stringify({ document: name, output: 'web', availability: odd.availability, root: decisions })
      await writeFile(join(out, 'records', name.replace(/\.xml$/i, '.json')), json)
    }
    docs.push(doc)
    if (doc.malformed) console.error(`  ${name}: XML nicht wohlgeformt: ${doc.malformed}`)
    for (const warning of doc.warnings) console.warn(`  ${located(name, warning)}`)
  }

  const source = posix(relative(resolve(here, '..'), src))
  const blob = source.startsWith('..') ? null : `${BLOB}/${source}`
  await writeFile(join(out, 'index.html'), indexPage(docs, source, blob, odd.availability))
  await writeFile(join(out, 'source.html'), sourcePage(blob))
  await writeFile(join(out, 'search.html'), searchPage(docs))
  await writeFile(join(out, 'varianten.html'), synopsesPage(synopses))
  await writeFile(join(out, 'gedichte.html'), transmissionPage(docs, synopses, heads))
  for (const synopsis of synopses) {
    await writeFile(join(out, synopsisHref(synopsis.id)), synopsisPage(synopsis))
  }
  const gaps = coverage(odd).map(inGerman).sort((a, b) => a.localeCompare(b, 'de'))
  const typos = synopses.flatMap((s) => s.typos.map((t) => ({
    href: `${synopsisHref(s.id)}#seg-${t.n}`, title: `${s.title} · Segment ${t.n}`, file: s.id,
    detail: `${t.letters}: ${Object.entries(t.readings).map(([siglum, text]) => `${siglum} ${text}`).join(' · ')}`,
  })))
  const oddPath = posix(relative(resolve(here, '..'), ODD))
  await writeFile(join(out, 'findings.html'), findingsPage(docs, odd.findings.map(sayFinding), gaps, typos,
    oddPath.startsWith('..') ? null : `${BLOB}/${oddPath}`))
  await buildIndex(docs, out)

  console.log(`Varianten: ${synopses.length} Gedichte aus ${posix(relative(resolve(here, '..'), ALIGNMENTS))}.`)

  const named = new Set(docs.flatMap((doc) => Object.keys(doc.entities)))
  console.log(`Register: ${Object.keys(registers).length} Einträge, ${named.size} im Korpus genannt.`)

  const flagged = docs.filter((d) => d.warnings.length).length
  const malformed = docs.filter((d) => d.malformed).length
  const unread = malformed ? `, ${malformed} nicht wohlgeformt` : ''
  console.log(`${docs.length} Dokumente gerendert nach ${out} (${flagged} mit Hinweisen${unread}).`)
  console.log(`ODD: ${odd.reached.models.size} Modelle haben gegriffen, ${gaps.length} Lücke(n) — siehe findings.html.`)
  if (records) console.log(`Entscheidungen der ODD: ${out}/records.`)

  // The corpus is rendered whatever the ODD says; a flaw in the ODD still fails the run, since
  // every page was rendered without what it asked for. A malformed document is the corpus's, not the
  // ODD's: it is reported loudly, but the other pages are still published.
  if (odd.findings.length) {
    for (const finding of odd.findings) console.error(`  ODD: ${located(basename(ODD), sayFinding(finding))}`)
    console.error(`ODD: ${odd.findings.length} Befund(e) — siehe findings.html.`)
    process.exitCode = 1
  }
  if (malformed) {
    const message = `${malformed} Dokument(e) nicht wohlgeformt, ohne Text — siehe findings.html.`
    console.error(message)
    // Shown as a warning on the CI run's summary, without failing it.
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=XML nicht wohlgeformt::${message}`)
  }
  if (filters.length) console.log('Gefilterter Lauf: index.html führt nur diese Dokumente auf.')
}

await main()
