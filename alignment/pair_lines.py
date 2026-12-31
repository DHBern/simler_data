"""
The model that proposes how the lines pair where the alignment is in doubt, as
this project asks it; a person accepts or rejects in the editor (W, Shift+W).

`pipeline.py` uses it on every document aligned here; on its own it measures:

    python alignment/pair_lines.py --evaluate       # against LERA's alignments of n1 and n69

The work is `textalign.io.line_model`; this file adds what is the project's:
the model measured best (`line-pairing.md`) and a cache
(`line-pairings.cache.json`, committed), so no question is paid for twice and
the pipeline can rerun at no cost.

    GPUSTACK_URL      e.g. https://gpustack.unibe.ch/v1-openai
    GPUSTACK_API_KEY
    GPUSTACK_LINE_MODEL  default qwen3.8-27b
"""

import argparse
import json
import os
import sys
from pathlib import Path

from classify import endpoint, offline
from pipeline import aligned, from_lera, load_textalign

HERE = Path(__file__).resolve().parent
CACHE = HERE / 'line-pairings.cache.json'


def asker(online: bool):
    from textalign.io.line_model import LineAsker
    url, key = endpoint() or ('', '')
    # Thinking off: a reasoning model left to think takes minutes per question.
    ask = LineAsker(url, os.environ.get('GPUSTACK_LINE_MODEL', 'qwen3.8-27b'), key,
                    options={'chat_template_kwargs': {'enable_thinking': False}})
    return ask if online else offline(ask)


def load_cache() -> dict:
    return json.loads(CACHE.read_text('utf-8')) if CACHE.exists() else {}


def save_cache(cache: dict) -> None:
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=0, sort_keys=True), 'utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('names', nargs='*', help='poems with a LERA alignment; default: n1 n69')
    parser.add_argument('--evaluate', action='store_true',
                        help="realign the poems here and measure the proposals against LERA's alignment")
    args = parser.parse_args()
    if not args.evaluate:
        parser.error('pairing lines is part of pipeline.py; here: --evaluate')

    load_textalign()
    from textalign.converters import use_utf8_stdio
    from textalign.io.line_model import evaluate, pair_lines
    from textalign.llm import Progress
    use_utf8_stdio()  # early modern text, and `→`, on a Windows console
    if not endpoint():
        sys.exit('Set GPUSTACK_URL and GPUSTACK_API_KEY, see alignment/workflow.md.')

    ask, cache = asker(online=True), load_cache()
    try:
        for poem in args.names or ['n1', 'n69']:
            proposed, stats = pair_lines(aligned(HERE / 'import' / poem), ask,
                                         cache=cache, progress=Progress(lambda: save_cache(cache)))
            result = evaluate(from_lera(HERE / 'enhanced' / f'{poem}.json'), proposed)
            print(f"{poem}: {stats['windows']} windows, {result['proposals']} proposals — "
                  f"{result['fixes']} fix the alignment, {result['breaks']} break it, {result['mixed']} mixed "
                  f"(line pairs: {result['right']} right, {result['wrong']} wrong, by LERA)")
    finally:
        save_cache(cache)


if __name__ == '__main__':
    sys.exit(main())
