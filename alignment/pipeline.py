"""
From the TEI to the alignment documents the preview and the editor read, in one run.

    python alignment/pipeline.py               # every poem in two or more witnesses
    python alignment/pipeline.py n69 n42       # or just these
    python alignment/pipeline.py --no-import   # the witness files are current

1. **Import**: `import.xsl` writes each poem's witness files to `import/`.
2. **Align**: one document per poem in `documents/`, Alignment JSON 1.0. What a
   person has done wins, in this order: a document corrected in the editor
   (`corrected/`), then a LERA export (`enhanced/`), then TextAlign's alignment.
3. **Rules**: in documents aligned here, a word one witness writes as two
   is joined into one place first (word division); then the rule
   cascade types every variant place it can (`by: "rule"`).
4. **Lines**: a model proposes how the lines of doubtful rows pair, in documents
   aligned here; a person accepts or rejects in the editor (`pair_lines.py`).
5. **Classify**: a model proposes a type for the places left (`classify.py`). Then
   the readings are compared two by two: a type they are too unlike for becomes
   `uncertain`, and what the rules settle between single prints is recorded.
6. **Measure**: what is left for a person, in `estimate.json` (`estimate.py`).

The documents are published to `documents/` only when every poem succeeded;
a run with a failure exits with 1 and leaves `documents/` and `estimate.json`
as they were. `run.json` says what the last run made, skipped (a poem in one
witness) and failed on, whether it published, and which stale documents it
removed.

Every model answer is cached (`*.cache.json`, committed), so a rerun costs
nothing and gives the same documents. The model is asked only what the caches
do not know, and only where `GPUSTACK_URL` and `GPUSTACK_API_KEY` are set; without
them, or with `--offline`, a run answers from the caches alone.
"""

import argparse
import functools
import json
import os
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path

from lxml import etree

from categories import SETTINGS

HERE = Path(__file__).resolve().parent
#: Where the witnesses' TEI is, as a witness's `source` names it (relative to the repository).
TEI = 'webdav/data/sources/tei'
NS = {'tei': 'http://www.tei-c.org/ns/1.0'}
XML_ID = '{http://www.w3.org/XML/1998/namespace}id'


def load_textalign(path: Path = Path(os.environ.get('TEXTALIGN', HERE.parent.parent / 'text-alignment'))):
    """Put the text-alignment checkout on the path ($TEXTALIGN, or a sibling checkout)."""
    if not (path / 'textalign').is_dir():
        sys.exit(f"text-alignment not found at {path}\nSet TEXTALIGN to its checkout.")
    sys.path.insert(0, str(path.resolve()))


def witness(path: Path):
    """One witness file: its siglum, and its lines (heads included) as `(xml:id, text)`."""
    root = etree.parse(str(path)).getroot()
    abbr = root.find('.//tei:sourceDesc//tei:abbr', NS)
    siglum = (abbr.text or path.stem) if abbr is not None else path.stem
    lines = [(node.get(XML_ID), ' '.join(node.itertext()).strip())
             for node in root.xpath('//tei:body//tei:head | //tei:body//tei:l | //tei:body//tei:p', namespaces=NS)]
    return siglum, [line for line in lines if line[1]]


def from_lera(path: Path):
    """
    A LERA export, converted, its rows given their `refs`. LERA prints a row's
    line ids without saying whose they are; `import.xsl` mints them as
    `<siglum>-l0001`, so here, and only here, the prefix says.
    """
    from textalign.io.alignment_document import from_enhanced
    doc = from_enhanced(json.loads(path.read_text('utf-8')))
    for seg in doc['segments']:
        marks = seg['ext']['lera'].get('line_marks', [])
        refs = {w['siglum']: ids for w in doc['witnesses']
                if (ids := [m for m in marks if m.startswith(f"{w['siglum']}-")])}
        if refs:
            seg['refs'] = refs
    return doc


@functools.cache
def _text(file: str) -> str:
    return (HERE.parent / file).read_text('utf-8')


def sources(poem: Path) -> dict:
    """Siglum → the witness's TEI file, with the poem's id where it has one: `webdav/data/sources/tei/A_1648.xml#n69`."""
    out = {}
    for path in sorted(poem.glob('*.xml')):
        file = f"{TEI}/{path.stem.removeprefix(poem.name + '-')}.xml"
        # A poem found by its heading (`import-extras.xml`) has no id in the print.
        out[witness(path)[0]] = file + (f'#{poem.name}' if f'xml:id="{poem.name}"' in _text(file) else '')
    return out


def aligned(poem: Path, algorithm: str = 'dekker'):
    """The poem aligned here, one segment per verse line."""
    from textalign import Collation
    from textalign.io.variant_rules import RuleNormalizer
    from textalign.io.alignment_document import from_collation, line_boundaries
    from textalign.io.line_model import whole_lines

    # Words the rule cascade calls no difference (`auff`/`auf`, `vnd`/`und`) are
    # anchors, not variants: 23 % fewer unrelated lines paired over the corpus.
    collation = Collation(algorithm=algorithm, normalizer=RuleNormalizer())
    names = {}
    for path in sorted(poem.glob('*.xml')):
        siglum, lines = witness(path)
        names[siglum] = path.stem
        # Each token keeps its line's id (`ref`), and a row's refs are its tokens',
        # so a synopsis row points back at the print even where the aligner sets a
        # word apart from its verse (a stanza number `1`), and the editor keeps
        # them right through its edits.
        collation.add_witness(siglum, lines=lines)

    table = collation.collate().graph.to_alignment_table()
    return whole_lines(from_collation(table, segment_boundaries=line_boundaries(table, collation.witnesses),
                                      names=names, aligned_by=collation.provenance()))


def document(poem: Path, algorithm: str, corrected: Path, lera: Path):
    """A poem's document as the pipeline starts from it, and where it came from."""
    from textalign.io.alignment_document import blob_sha, compare_sources, read_alignment_document
    mine, export = corrected / f'{poem.name}.json', lera / f'{poem.name}.json'
    # A corrected document of an older version is upgraded on reading.
    doc, origin = ((read_alignment_document(mine), 'corrected') if mine.exists()
                   else (from_lera(export), 'LERA') if export.exists()
                   else (aligned(poem, algorithm), 'here'))
    src = sources(poem)
    for w in doc['witnesses']:
        if w['siglum'] in src:
            w.setdefault('source', src[w['siglum']])
        if w['siglum'] in SETTINGS['years']:  # which print is the earlier: whether an omission is added or deleted
            w['date'] = SETTINGS['years'][w['siglum']]
    if origin == 'corrected':  # the editor opens this one while that is the version saved last
        doc['meta']['based_on'] = blob_sha(mine)
    # Neither a correction nor an export is replaced when the TEI changes: say what it lacks.
    doc['meta'].pop('source_changes', None)
    if changes := compare_sources(doc, dict(witness(path) for path in sorted(poem.glob('*.xml')))):
        doc['meta']['source_changes'] = changes
    doc['settings']['keep_apart'] = SETTINGS['keepApart']  # for the rules, here and in the editor
    return doc, origin


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('ids', nargs='*', help='poem ids; default: every poem in two or more witnesses')
    parser.add_argument('--no-import', action='store_true', help='keep the witness files in import/ as they are')
    parser.add_argument('--offline', action='store_true', help='answer from the caches only, even with a key set')
    parser.add_argument('--redo', action='store_true', help="replace the model's unconfirmed types")
    parser.add_argument('--algorithm', default='dekker')
    parser.add_argument('--import-dir', type=Path, default=HERE / 'import')
    parser.add_argument('--out', type=Path, default=HERE / 'documents')
    parser.add_argument('--estimate', type=Path, default=HERE / 'estimate.json')
    parser.add_argument('--manifest', type=Path, default=HERE / 'run.json',
                        help='what the run published, skipped and failed on')
    args = parser.parse_args()

    if not args.no_import:
        params = [f"ids={' '.join(args.ids)}"] if args.ids else []
        subprocess.run(['java', '-jar', 'saxon-he-12.9.jar', '-it', '-xsl:alignment/import.xsl', *params],
                       cwd=HERE.parent, check=True, stdout=subprocess.DEVNULL)

    load_textalign()
    from textalign.converters import use_utf8_stdio
    from textalign.io.alignment_document import validate, write_alignment_document
    from textalign.io.line_model import pair_lines
    from textalign.io.variant_model import classify_by_model
    from textalign.io.variant_rules import classify_by_rules, join_split_words
    from textalign.llm import Progress
    import classify
    import estimate
    import pair_lines as lines

    use_utf8_stdio()  # early modern text, and `→`, on a Windows console
    online = not args.offline and classify.endpoint() is not None
    line_ask, line_cache = lines.asker(online), lines.load_cache()
    type_ask, type_cache = classify.asker(online), classify.load_cache()
    # A line per question the model is asked; what the caches answer goes unprinted.
    printer = Progress(lambda: (lines.save_cache(line_cache), classify.save_cache(type_cache)))
    progress = lambda done, total, what, verdict, asked: asked and printer(
        done, total, what, verdict if online else 'not in the cache, not asked', asked)
    typed = lambda done, total, group, relation, asked: progress(
        done, total, ' | '.join(group['readings']), relation['type'] if relation else 'no usable answer', asked)

    def process(poem: Path):
        doc, origin = document(poem, args.algorithm, HERE / 'corrected', HERE / 'enhanced')
        counts = {}
        if origin == 'here':  # LERA's rows and a person's are theirs
            doc, counts['joined'] = join_split_words(doc)
        doc, counts['rule'] = classify_by_rules(doc)
        if origin == 'here':
            doc, stats = pair_lines(doc, line_ask, cache=line_cache, progress=progress)
            counts.update(lines=stats['proposed'], unanswered=stats['failed'])
        doc, stats = classify_by_model(doc, type_ask, cache=type_cache, redo=args.redo, progress=typed)
        counts['model'] = stats['places']
        counts['unanswered'] = counts.get('unanswered', 0) + stats['failed']
        doc, counts['doubted'] = classify.compare_pairs(doc)
        problems = validate(doc)
        if problems:
            raise ValueError(problems[0] + (f' (and {len(problems) - 1} more)' if len(problems) > 1 else ''))
        return doc, origin, counts

    poems = [args.import_dir / i for i in args.ids] if args.ids else \
        sorted(p for p in args.import_dir.iterdir() if p.is_dir() and p.name != 'lines')
    # The documents are made in a folder of their own and published only when
    # every poem succeeded: a run that fails leaves `documents/` as it was.
    staging = args.out.with_name(f'.{args.out.name}.staging')
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    run = {'poems': args.ids or 'all', 'documents': {}, 'outdated': {}, 'skipped': {}, 'failed': {}, 'removed': []}
    total = {}
    try:
        for poem in poems:
            witnesses = len(list(poem.glob('*.xml')))
            if witnesses < 2:
                if args.ids and not witnesses:  # asked for by name, so not to be passed over
                    run['failed'][poem.name] = f'no witness files in {poem}'
                else:
                    run['skipped'][poem.name] = f'{witnesses} witness'
                continue
            try:
                doc, origin, counts = process(poem)
            except Exception as error:
                run['failed'][poem.name] = f'{type(error).__name__}: {error}'
                print(f"! {poem.name}: {error}")
                continue
            write_alignment_document(doc, staging / f'{poem.name}.json')
            run['documents'][poem.name] = origin
            if 'source_changes' in doc['meta']:
                run['outdated'][poem.name] = doc['meta']['source_changes']
            for k, v in counts.items():
                total[k] = total.get(k, 0) + v
    finally:
        lines.save_cache(line_cache)
        classify.save_cache(type_cache)

    run['published'] = not run['failed']
    if run['published']:
        args.out.mkdir(parents=True, exist_ok=True)
        for f in sorted(staging.glob('*.json')):
            os.replace(f, args.out / f.name)
        # A poem that no longer qualifies — an id corrected in the TEI, a witness
        # dropped — must not leave its document behind for the preview to show.
        if not args.ids:
            stale = sorted(f for f in args.out.glob('*.json') if f.stem not in run['documents'])
            for f in stale:
                f.unlink()
            run['removed'] = [f.stem for f in stale]
    shutil.rmtree(staging, ignore_errors=True)
    run['totals'] = total
    args.manifest.write_text(json.dumps(run, ensure_ascii=False, indent=1, sort_keys=True) + '\n', 'utf-8')

    origins = Counter(run['documents'].values())
    print(f"{len(run['documents'])} documents: {origins['corrected']} corrected by hand, "
          f"{origins['LERA']} from LERA, {origins['here']} aligned here; "
          f"{len(run['skipped'])} skipped, in one witness only")
    print(f"{total.get('joined', 0)} words written as two joined; "
          f"types: {total.get('rule', 0)} by rule, {total.get('model', 0)} by the model, "
          f"{total.get('doubted', 0)} of them made uncertain; "
          f"{total.get('lines', 0)} line pairings proposed; "
          f"{total.get('unanswered', 0)} questions without an answer{'' if online else ' (offline: asked nothing)'}")
    for poem, changes in run['outdated'].items():
        print(f"! {poem}: the TEI has changed since: {json.dumps(changes, ensure_ascii=False)}")
    if not run['published']:
        print(f"! {len(run['failed'])} failed ({', '.join(run['failed'])}): nothing published, "
              f"{args.out} is as it was; see {args.manifest}")
        return 1
    print(f"published to {args.out}" + (f"; removed {len(run['removed'])} stale: {', '.join(run['removed'])}"
                                        if run['removed'] else ''))
    estimate.write(args.out, args.estimate)
    return 0


if __name__ == '__main__':
    sys.exit(main())
