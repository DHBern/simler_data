"""
TextAlign, and what this edition tells it: `PROJECT` is `textalign.json`, the
file to change for the categories, the prints and their years, the types'
definitions and the words the rules keep apart. TextAlign, its editor and
`preview/alignments.ts` read it too. The documents know nothing of the
categories, so a change there asks no model and rewrites no document; the other
settings take a pipeline run, and another definition asks the model again.
"""

import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The text-alignment checkout: $TEXTALIGN, or a sibling of this repository.
TEXTALIGN = Path(os.environ.get('TEXTALIGN', HERE.parent.parent / 'text-alignment'))
if not (TEXTALIGN / 'textalign').is_dir():
    sys.exit(f'text-alignment not found at {TEXTALIGN}\nSet TEXTALIGN to its checkout.')
sys.path.insert(0, str(TEXTALIGN.resolve()))

from textalign.io.project import read_project  # noqa: E402

PROJECT = read_project(HERE / 'textalign.json')
