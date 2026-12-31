"""
The model that types the variant places the rules leave, as this project asks it.

`pipeline.py` uses it on every document; on its own it measures and lists:

    python alignment/classify.py --evaluate         # against a person's classifications
    python alignment/classify.py --evaluate --rules n1 n69  # sanity check: the rules' places
    python alignment/classify.py --models           # what the server offers

The work is `textalign.io.variant_model`; this file only adds what is the
project's: the relation types as `relation-types.md` defines them, few-shot
examples from what the HiWis have confirmed in `corrected/`, and a cache
(`classifications.cache.json`, committed) so no question is paid for twice.
`compare_pairs` then compares each place's readings two by two.

    GPUSTACK_URL      e.g. https://gpustack.unibe.ch/v1-openai
    GPUSTACK_API_KEY
    GPUSTACK_MODEL    default qwen3.8-27b; --models lists the others
"""

import argparse
import copy
import json
import os
import sys
from itertools import combinations
from pathlib import Path

from categories import SETTINGS
from pipeline import load_textalign

HERE = Path(__file__).resolve().parent
CACHE = HERE / 'classifications.cache.json'
MODEL = 'qwen3.8-27b'


def endpoint():
    """`(url, key)` from the environment, or None where either is missing."""
    url, key = (os.environ.get(v, '').strip() for v in ('GPUSTACK_URL', 'GPUSTACK_API_KEY'))
    return (url, key) if url and key else None


def offline(ask):
    """`ask` answering nothing, so only the cache does: its version, and so its cache keys, stay the same."""
    ask.chat = lambda *question: None
    return ask


def definitions() -> str:
    """The bullet list of `relation-types.md`, as the model is told it."""
    return '\n'.join(line for line in (HERE / 'relation-types.md').read_text('utf-8').splitlines()
                     if line.startswith('- '))


def load(path: Path):
    from textalign.io.alignment_document import read_alignment_document
    return read_alignment_document(json.loads(path.read_text('utf-8')))


def asker(online: bool, examples: bool = True):
    """
    The asker: the definitions, and as examples what a person confirmed in
    `corrected/` — unless the model is being graded on those (`examples=False`).
    """
    from textalign.io.variant_model import OpenAIAsker, examples_from
    url, key = endpoint() or ('', '')
    shown = examples_from(load(p) for p in sorted((HERE / 'corrected').glob('*.json'))) if examples else []
    # A reasoning model (Qwen3 …) left to think spends minutes and thousands of
    # tokens on a one-word answer, and may run out before giving it.
    ask = OpenAIAsker(url, os.environ.get('GPUSTACK_MODEL', '').strip() or MODEL, key, definitions(), shown,
                      options={'chat_template_kwargs': {'enable_thinking': False}})
    return ask if online else offline(ask)


def load_cache() -> dict:
    return json.loads(CACHE.read_text('utf-8')) if CACHE.exists() else {}


def save_cache(cache: dict) -> None:
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0, sort_keys=True), 'utf-8')


def compare_pairs(doc) -> tuple:
    """
    What a place's one type cannot say, from its readings two by two:

    - a type for one word that the model gave to readings unlike in word form
      becomes `uncertain`: it overlooked one of them (`doubt_types`);
    - where three or more readings part, the pairs of prints that a rule settles
      go with its step into the column's `ext.simler.settled` (`[["A", "B", "case"]]`),
      unless the place's own rule says as much: a page showing only some of the
      prints then knows what is left between them.

    Returns the copy, and how many of the model's types became uncertain.
    """
    from textalign.io.alignment_document import derive_apparatus
    from textalign.io.variant_model import doubt_types
    from textalign.io.variant_rules import RULES, rule_relation
    doc, doubted = doubt_types(doc, rationale='{type} vorgeschlagen, aber die Lesarten sind zu ungleich')
    steps = {name for name, *_ in RULES}
    for seg in doc['segments']:
        for entry in derive_apparatus(doc, seg):
            column = seg['columns'][entry['column']]
            readings = {s: r for s, r in entry['readings'].items() if 'span' in seg['cells'][s]}
            forms, relation = set(readings.values()), column.get('relation', {})
            ext = {k: v for k, v in column.pop('ext', {}).items() if k != 'simler'}
            if len(forms) > 2:
                rules = [(a, b, rule_relation([readings[a], readings[b]], SETTINGS['keepApart']))
                         for a, b in combinations(readings, 2)]
                settled = [[a, b, r['rule']] for a, b, r in rules if r and r['rule'] in steps]
                if any(step != relation.get('rule') for *_, step in settled):
                    ext['simler'] = {'settled': settled}
            if ext:
                column['ext'] = ext
    return doc, doubted


def blind(doc, rules: bool):
    """
    `doc` with the classifications to test against removed — a person's, and
    with `rules` the rules' — and the model's earlier proposals, to be made anew.
    """
    doc = copy.deepcopy(doc)
    for seg in doc['segments']:
        for column in seg['columns']:
            by = column.get('relation', {}).get('by')
            if by in (None, 'model') or (rules and by == 'rule'):
                column.pop('relation', None)
    return doc


def report(results) -> str:
    """Per-document `evaluate` results, summed, as a Markdown table."""
    confusion, places, buckets = {}, 0, {}
    for r in results:
        places += r['places']
        for truth, row in r['confusion'].items():
            for guess, n in row.items():
                confusion.setdefault(truth, {}).setdefault(guess, 0)
                confusion[truth][guess] += n
        for b in r['confidence']:
            seen = buckets.setdefault((b['from'], b['to']), [0, 0])
            seen[0] += b['proposed']
            seen[1] += b['correct']
    proposed = sum(sum(row.values()) for row in confusion.values())
    correct = sum(row.get(t, 0) for t, row in confusion.items())
    pct = lambda a, b: f'{100 * a / b:.0f} %' if b else '–'
    lines = [f'{places} places, {proposed} proposed ({pct(proposed, places)}), '
             f'{correct} correct ({pct(correct, proposed)})', '',
             '| type | support | precision | recall |', '| --- | ---: | ---: | ---: |']
    for t in sorted(set(confusion) | {g for row in confusion.values() for g in row}):
        hit = confusion.get(t, {}).get(t, 0)
        said = sum(row.get(t, 0) for row in confusion.values())
        support = sum(confusion.get(t, {}).values())
        lines.append(f'| {t} | {support} | {pct(hit, said)} | {pct(hit, support)} |')
    lines += ['', '| confidence | proposed | correct |', '| --- | ---: | ---: |']
    lines += [f'| {lo}–{hi} | {n} | {pct(ok, n)} |' for (lo, hi), (n, ok) in sorted(buckets.items())]
    lines += ['', 'Confusion (gold → model):']
    lines += [f'- {t}: ' + ', '.join(f'{g} {n}' for g, n in sorted(row.items(), key=lambda x: -x[1]))
              for t, row in sorted(confusion.items())]
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('names', nargs='*', help='with --evaluate: poem ids or document paths (default: corrected/)')
    parser.add_argument('--evaluate', action='store_true',
                        help="classify blind and compare with a person's classifications")
    parser.add_argument('--rules', action='store_true', help="with --evaluate: test against the rules' as well")
    parser.add_argument('--models', action='store_true', help='list the models the server offers')
    args = parser.parse_args()
    if not (args.evaluate or args.models):
        parser.error('classifying is part of pipeline.py; here: --evaluate or --models')

    load_textalign()
    from textalign.converters import use_utf8_stdio
    from textalign.llm import Progress
    use_utf8_stdio()  # early modern text, and `→`, on a Windows console
    if not endpoint():
        sys.exit('Set GPUSTACK_URL and GPUSTACK_API_KEY, see alignment/workflow.md.')

    if args.models:
        import urllib.request
        url, key = endpoint()
        request = urllib.request.Request(f"{url.rstrip('/')}/models", headers={'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(request, timeout=30) as response:
            print('\n'.join(m['id'] for m in json.loads(response.read())['data']))
        return

    from textalign.io.variant_model import classify_by_model, evaluate
    from textalign.io.variant_rules import classify_by_rules
    if args.rules and not args.names:
        sys.exit("Name a few poems to test on the rules' places, e.g. n1 n69.")
    # Graded against the documents the examples come from, the model would be
    # reading its own crib sheet, so it gets none.
    ask, cache = asker(online=True, examples=False), load_cache()
    printer = Progress(lambda: save_cache(cache))
    progress = lambda done, total, group, relation, asked: printer(
        done, total, ' | '.join(group['readings']), relation['type'] if relation else 'no usable answer', asked)
    paths = ([Path(n) if n.endswith('.json') else HERE / 'documents' / f'{n}.json' for n in args.names]
             or sorted((HERE / 'corrected').glob('*.json')))
    results = []
    try:
        for path in paths:
            doc = load(path)
            if args.rules:
                doc, _ = classify_by_rules(doc)
            print(path.stem, flush=True)
            proposed, _ = classify_by_model(blind(doc, args.rules), ask, cache=cache, progress=progress)
            results.append(evaluate(doc, proposed, rules=args.rules))
    finally:
        save_cache(cache)
    print(f'{ask.model}, {len(paths)} documents\n\n{report(results)}')


if __name__ == '__main__':
    sys.exit(main())
