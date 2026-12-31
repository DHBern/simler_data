"""
What is left for a person to do, measured on the documents as the pipeline left them.

    python alignment/estimate.py                     # documents/ to estimate.json
    python alignment/estimate.py --documents DIR --out other.json

`pipeline.py` runs this last. With `textalign.io.alignment_quality` it counts

- **rows**: how many hold every witness, how many only one, and how many the
  alignment editor marks **doubtful** (`doubts`) — with the editor's reasons,
  per row, which is what the synopsis pages mark;
- **unrelated line pairs**: two lines in one row that do not correspond;
- **variant places**, by type and by who typed them: the rules, the model, a
  person, or nobody yet;
- the model's **proposals** of how lines pair, and its confidence;
- the **categories** of `categories.json`, by who typed them, whole lines more
  or less apart, and what is **to check** first, all prints and the default ones;
- **moved lines**: a line unlike the others of its row, but like another print's
  line at least two rows away that its own print does not answer;
- **probable typos**: two readings that differ in one letter only, the pair a
  typical misreading of Fraktur (f for long s, `nnd` / `und`) - for the
  editors to check in the TEI, listed on the preview's Hinweise page.

`estimate.json` is the worklist (the poems ranked by doubtful rows), the
preview's source for its marks, and the presentation's for its charts. To
compare aligners, write their documents elsewhere (`pipeline.py --algorithm …
--out DIR`) and measure that directory.
"""

import argparse
import json
import sys
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

from categories import SETTINGS, category, direction
from pipeline import load_textalign

HERE = Path(__file__).resolve().parent
#: Letters a transcriber of Fraktur confuses: `ſ` and `f`, `n` and `u`, `c` and `e` …
MISREADINGS = {frozenset(p) for p in ('fſ', 'fs', 'nu', 'ce', 'il', 'hr')}
#: A line at least this long, in word forms, unlike its row below `UNLIKE` and like another from `MOVED`.
SHORTEST, UNLIKE, MOVED = 14, 0.55, 0.7


def misreading(a: str, b: str) -> str:
    """The pair of letters two readings differ in, if that is all and a typical misreading: `f/ſ`."""
    a, b = a.lower(), b.lower()
    apart = [(x, y) for x, y in zip(a, b) if x != y] if len(a) == len(b) else []
    return '/'.join(sorted(apart[0])) if len(apart) == 1 and frozenset(apart[0]) in MISREADINGS else ''


def moved_lines(doc) -> list:
    """The lines that seem to stand elsewhere: `{segment, siglum, like}`, the rows' ids."""
    from textalign.io.alignment_document import reading, tokens_by_siglum
    from textalign.io.variant_rules import word_form

    def like(a, b):
        match = SequenceMatcher(None, a, b)
        return match.ratio() if match.real_quick_ratio() >= UNLIKE and match.quick_ratio() >= UNLIKE else 0

    tokens = tokens_by_siglum(doc)
    rows = [{s: word_form(reading(tokens[s], seg['cells'][s]['span'])) for s in tokens if 'span' in seg['cells'][s]}
            for seg in doc['segments']]
    found = []
    for i, row in enumerate(rows):
        for siglum, line in row.items():
            if len(line) < SHORTEST or any(like(line, other) >= UNLIKE for s, other in row.items() if s != siglum):
                continue
            there = [(like(line, b), j) for j, other in enumerate(rows) if abs(i - j) > 1 for s, b in other.items()
                     if s != siglum and len(b) >= SHORTEST and (siglum not in other or like(other[siglum], b) < UNLIKE)]
            score, j = max(there, default=(0, 0))
            if score >= MOVED:
                found.append({'segment': doc['segments'][i]['id'], 'siglum': siglum, 'like': doc['segments'][j]['id']})
    return found


def measure(doc) -> dict:
    """One document: the library's `quality`, the doubtful rows by id, the places by type and source."""
    from textalign.io.alignment_document import derive_apparatus
    from textalign.io.alignment_quality import doubts, quality
    from textalign.io.variant_rules import SAME_WORD, rule_relation

    out = {**quality(doc), 'proposals': sum(p.get('by') == 'model' for p in doc.get('proposals', [])),
           'doubts': {}, 'typos': [], 'work': Counter(), 'types': Counter(), 'confidence': Counter(),
           'categories': Counter(), 'lines': Counter(), 'to_check': 0, 'to_check_default': 0}
    sigla = [w['siglum'] for w in doc['witnesses']]
    for i, seg in enumerate(doc['segments']):
        present = [s for s in sigla if 'span' in seg['cells'][s]]
        if why := doubts(doc, seg):
            out['doubts'][seg.get('id', str(i + 1))] = why
        # Each row once: what a person corrects, else glances at, else nothing.
        out['work']['doubtful' if why else 'alone' if len(present) == 1 else 'fine'] += 1
        # A print with no text in the row: a whole line more or less.
        if present and len(present) < len(sigla):
            line = direction({s: s in present for s in sigla})
            out['lines'][line] += 1
            first = line in SETTINGS['checkFirst']
            out['to_check'] += first
            out['to_check_default'] += first and sum(s in SETTINGS['witnesses'] for s in sigla) > 1
        for entry in derive_apparatus(doc, seg):
            relation = entry.get('relation')
            if relation:
                out['types'][f"{relation['type']} {relation.get('by', 'person')}"] += 1
                if relation.get('by') == 'model':
                    out['confidence'][str(relation.get('confidence', ''))] += 1
            else:
                out['types']['open'] += 1
            # A person who typed the place has looked at it already.
            readings = {s: entry['readings'][s] for s in present}
            cat = category(relation, readings)
            out['categories'][f"{cat} {relation.get('by', 'person') if relation else 'none'}"] += 1
            if not relation or 'by' in relation:
                out['to_check'] += cat in SETTINGS['checkFirst']
                # Within the default prints only where those part here, and more than a rule settles.
                among = [r for s, r in readings.items() if s in SETTINGS['witnesses']]
                out['to_check_default'] += (cat in SETTINGS['checkFirst'] and len(set(among)) > 1
                                            and (rule_relation(among, SETTINGS['keepApart']) or {}).get('type') not in SAME_WORD)
            forms = sorted(set(readings.values()))
            if (not relation or 'by' in relation) and len(forms) == 2 and (letters := misreading(*forms)):
                out['typos'].append({'segment': seg.get('id', str(i + 1)), 'readings': readings, 'letters': letters})
    out['typos_found'] = len(out['typos'])
    out['moved'] = moved_lines(doc)
    out['moved_found'] = len(out['moved'])
    return out


def write(documents: Path, out: Path) -> dict:
    """Measure every document in `documents`, write `out`, and print the summary."""
    from textalign.io.alignment_document import read_alignment_document

    total, rows, types, confidence, poems = Counter(), Counter(), Counter(), Counter(), {}
    categories, lines = Counter(), Counter()
    for path in sorted(documents.glob('*.json')):
        doc = read_alignment_document(json.loads(path.read_text('utf-8')))
        m = measure(doc)
        types.update(m.pop('types'))
        confidence.update(m.pop('confidence'))
        rows.update(m.pop('work'))
        categories.update(m.pop('categories'))
        lines.update(m.pop('lines'))
        total.update({k: v for k, v in m.items() if isinstance(v, int)}, poems=1, lera='aligned_by' not in doc['meta'])
        poems[path.stem] = m
    by = Counter()
    for key, n in types.items():
        by[key.split(' ')[1] if ' ' in key else key] += n

    share = lambda part: f"{100 * part / total['places']:.0f}%" if total['places'] else '-'
    print(f"{total['poems']} poems, {total['rows']} rows: {rows['doubtful']} doubtful, "
          f"{rows['alone']} holding one witness, {total['unrelated']} unrelated line pairs; "
          f"{total['proposals']} line pairings proposed")
    print(f"{total['places']} variant places: {by['rule']} ({share(by['rule'])}) typed by rule, "
          f"{by['model']} ({share(by['model'])}) by the model, {by['person']} by a person, "
          f"{by['open']} open; {sum(n for t, n in types.items() if t.startswith('omission'))} of them omissions")
    print(f"To check first ({', '.join(SETTINGS['checkFirst'])}): {total['to_check']} places and whole lines, "
          f"{total['to_check_default']} of them among {', '.join(SETTINGS['witnesses'])}; "
          f"whole lines: {lines['added']} added, {lines['deleted']} deleted")
    print(f"{total['moved_found']} lines that seem moved")
    print(f"{total['typos_found']} probable typos in the TEI (one letter, a typical misreading)")
    worst = sorted(poems.items(), key=lambda p: -p[1]['doubtful'])[:5]
    print('most doubtful rows: ' + ', '.join(f"{p} {m['doubtful']}" for p, m in worst))
    result = {'total': dict(total), 'rows': dict(rows), 'types': dict(sorted(types.items())),
              'categories': dict(sorted(categories.items())), 'lines': dict(sorted(lines.items())),
              'confidence': dict(sorted(confidence.items())), 'poems': poems}
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1), 'utf-8')
    print(f'Written to {out}')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--documents', type=Path, default=HERE / 'documents')
    parser.add_argument('--out', type=Path, default=HERE / 'estimate.json')
    args = parser.parse_args()
    load_textalign()
    from textalign.converters import use_utf8_stdio
    use_utf8_stdio()
    write(args.documents, args.out)


if __name__ == '__main__':
    sys.exit(main())
