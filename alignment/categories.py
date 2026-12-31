"""
The project's variant categories, read from `categories.json`, which is where to
change them: how the document's relation types fold, which prints and categories
a reader sees first, and what a person checks first. The documents know nothing
of this, so a change there asks no model and rewrites no document; only
`keepApart`, the words the rules must not call one, takes a pipeline run.
`preview/alignments.ts` reads the same file.
"""

import json
from pathlib import Path

SETTINGS = json.loads((Path(__file__).resolve().parent / 'categories.json').read_text('utf-8'))


def direction(has: dict) -> str:
    """
    `added` or `deleted`, from which prints (siglum to whether it has the text)
    have it: judged among the default prints where they part, else among all,
    by whether the earliest has it.
    """
    scope = {s: h for s, h in has.items() if s in SETTINGS['witnesses']}
    if len(set(scope.values())) < 2:
        scope = has
    first = min(scope, key=lambda s: SETTINGS['years'].get(s, 9999))
    return 'deleted' if scope[first] else 'added'


def category(relation: dict | None, readings: dict) -> str:
    """A place's category: its type's, an omission's direction, typed or not, else `open`."""
    if relation and relation['type'] != 'omission':
        return SETTINGS['types'].get(relation['type'], 'unclear')
    return direction({s: bool(r) for s, r in readings.items()}) if not all(readings.values()) else 'open'
