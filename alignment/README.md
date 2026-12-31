# Aligning the poems

Many poems stand in more than one print (A 1648, B 1653, C 1663, D 1688, single
prints). Here their versions are aligned word by word, and what differs is
classified: machines align and propose, a person decides. The results are the
synopsis pages of the [TEI preview](../preview/README.md).

![The TEI is aligned automatically, a model proposes, a person decides in the
editor, and the synopsis pages are built from the result](workflow.svg)

## Running it

```sh
python alignment/pipeline.py               # every poem in two or more witnesses
python alignment/pipeline.py n69 n42       # or just these
python alignment/pipeline.py --offline     # answer from the caches only
```

Needs Java with Saxon HE 12.9 (`saxon-he-12.9.jar` and its `lib/` at the repository
root), Python with `lxml`, and the alignment library TextAlign: `$TEXTALIGN` names its
folder.

| Step | What happens |
| --- | --- |
| 1. Import | [`import.xsl`](import.xsl) writes one file per poem and print, the text [cleaned](#the-witness-files) |
| 2. Align | One document per poem. What a person did wins: a document corrected in the editor (`corrected/`), then one aligned in LERA (`enhanced/`), then TextAlign's alignment |
| 3. Rules | Classify what is certain: punctuation, case, diacritics, ſ, u/v, doubled letters, word division, words a print lacks. This settles about four fifths of the variants |
| 4. Lines | Where a row is in doubt, a language model proposes how its lines pair |
| 5. Types | The model proposes a type for the variants the rules leave |
| 6. Measure | What is left for a person, per poem and row: `estimate.json` |

**The model** is asked only where `GPUSTACK_URL` (an OpenAI-compatible API) and
`GPUSTACK_API_KEY` are set. Its answers are cached and committed, so a rerun gives the same
documents and asks only what is new: after a change to the TEI or to the types' definitions.
Without a key, new questions wait, and the run says how many.

**A run publishes all or nothing.** If a poem fails, the run exits with 1 and leaves
`documents/` and `estimate.json` as they were; `run.json` says why. After a change to the TEI,
rerun and commit `documents/`, `estimate.json` and the caches: the preview is built from the
documents.

## What is classified

| | Category | What it is | Example | Proposed by |
| --- | --- | --- | --- | --- |
| 1.1 | **Hinzufügung** | A later print has more text: a word or a whole line | `– / ſich` | rules |
| 1.2 | **Streichung** | A later print has less text | `Teutſchen / –` | rules |
| 2 | **Wortvariante** | Another word, wording or word order | `figur / geſtalt` | model |
| 3 | **Grammatikvariante** | The same word in another form | `meinen / meine` | model |
| 4.1 | Interpunktion | Only the punctuation differs | `Dreyeinigkeit; / Dreyeinigkeit:` | rules |
| 4.2 | Orthographie | One word, written otherwise | `vnd / und`, `auff / auf` | rules, model |
| | *Unklar* | To be settled by hand: words that do not correspond, typos, numbers | `ſlimmet / ſtimmet` | model |

The synopsis first shows the prints A, B and C and all categories but 4.1 and 4.2; the rest is
a click away. What is shown first is also checked first.

- **Settings, not data.** [`textalign.json`](textalign.json) says which types make up a category,
  what is shown first, and how the types are defined for the model. The documents keep the
  finer types. Regrouping them needs neither the model nor new documents.
- **A proposal stays a proposal.** Every type says whether the rules, the model or a person gave
  it, and counts as automatic until a person confirms it.
- **Added or deleted** follows from the prints' years: whether the earliest has the text. A, B
  and C decide where they differ, else all prints.
- **One type per place, any selection of prints.** What the rules settle between two single
  prints is recorded beside the type, so the synopsis stays right when a print is hidden.

## Checking and correcting

In TextAlign's alignment editor, a web page that opens and saves the documents of this
repository. *GitHub…* asks for:

| Field | |
| --- | --- |
| Repository | `DHBern/simler_data` |
| Your branch | One of your own; a pull request from it is the review |
| Project file | `alignment/textalign.json` |
| Token | Fine-grained, for this repository, with *Contents: read and write* |

`?repo=DHBern/simler_data&project=alignment/textalign.json&open=n69.json` after the editor's
address opens a poem directly. `textalign edit alignment/documents/n69.json` does the same locally.

1. **Choose a poem**, those with the most doubtful rows in `estimate.json` first. If the toolbar
   says *Not up to date*, the document lacks a print or a change in the TEI: settle that first.
2. **Correct the rows.** <kbd>N</kbd> goes to the next one in doubt. Where other rows are
   proposed (⇄), <kbd>W</kbd> accepts and <kbd>Shift</kbd>+<kbd>W</kbd> rejects them.
   <kbd>Space</kbd> marks a row done. Save: each save is a commit to `corrected/`.
3. **Run the pipeline**, which classifies what changed. The editor then opens the new document,
   once it is on your branch.
4. **Confirm the types** under *Classified, not confirmed*: <kbd>Y</kbd> confirms, <kbd>T</kbd>
   corrects. Save.

Rows come before types: a model asked about two words that do not correspond names a type anyway.
Errors in the text are corrected in the TEI, never in the alignment.

## The witness files

`import.xsl` runs as step 1, or by hand, for one poem or for LERA:

```sh
java -jar saxon-he-12.9.jar -it -xsl:alignment/import.xsl ids=n69
java -jar saxon-he-12.9.jar -it -xsl:alignment/import.xsl "ids=n1 n2 n3" bundle=Psalmen "witnesses=A B"
```

| Parameter | Default | |
| --- | --- | --- |
| `ids` | all | Poem ids, separated by spaces |
| `witnesses` | all | Sigla to keep |
| `min-witnesses` | `2` | Only without `ids` |
| `bundle` | – | A name: all poems in one document per witness |
| `choice` | `sic` | The print's reading (`sic`, `abbr`, `orig`), or `corr` for the edited one |
| `mode` | `clean` | `verbatim` copies the text as encoded |
| `index-only` | `no` | Write only `import/index.csv`, the list of poems and their witnesses |
| `src`, `out`, `exclude`, `extras` | | Folders, files to skip (the normalised text of C), the extras file |

**A poem's `xml:id` is the same in every print**; that is what brings the versions together. The
siglum is the file name up to the first `_`. [`import-extras.xml`](import-extras.xml) overrides a
siglum, or finds a poem that has no id yet by its heading; delete an entry once the TEI has the id.

**Cleaned**, because page furniture and hyphens would otherwise count as variants:

| In the TEI | In the witness file |
| --- | --- |
| `fw`, `pb`, `cb`, `milestone`, `figure`, `graphic`, `del`, `note`, `anchor` | removed |
| `lb` | a space; with `@break="no"` the word is rejoined |
| `l[@next]` … `l[@prev]` | one line |
| `choice` | the branch chosen by the parameter |
| `hi`, `supplied`, `unclear`, `rs`, `num` … | their text |
| Notated music and its voices (*Cantus*, *Tenor* …) | left out: they repeat the first stanza |

Tune indications and closing lines stay, for they are printed text. The result is
`div[@type="poem"]` → `lg[@type="poem"]` → an `lg` per stanza → `l`, the form LERA reads. Every line
has an `xml:id` with its siglum (`A-l0007`), which leads from the alignment back to the source.

## With LERA instead

LERA's exports can take the place of the automatic alignment, for poems where one print is a
different redaction. Import the files of `import/<id>/` with the segmentation *in XML codiertes
Gedicht (`lg`- und `l`-Tags)*, export HTML and JSON, and convert both:

```sh
PYTHONPATH=$TEXTALIGN python -m textalign.converters.lera_html_to_json \
    n69.html --json n69.json -o alignment/enhanced/n69.json
```

The next run takes the poem from `enhanced/` and adds the types.

## In this folder

| Path | |
| --- | --- |
| `textalign.json` | The settings: prints and years, categories, types, words the rules keep apart |
| `pipeline.py` | Runs all steps |
| `import.xsl`, `import-extras.xml` | Step 1 |
| `pair_lines.py`, `classify.py` | Steps 4 and 5; `--evaluate` measures the model |
| `estimate.py`, `estimate.json` | Step 6 and its result |
| `project.py` | Finds TextAlign and reads the settings |
| `import/` | The witness files; only `index.csv` and `lines/` are committed |
| `documents/` | The alignments, as Alignment JSON 1.0: generated and committed |
| `corrected/` | What people saved in the editor |
| `enhanced/` | Alignments from LERA |
| `*.cache.json` | The model's answers |
| `run.json` | What the last run made, skipped and failed on; local |
| `workflow.dot`, `workflow.svg` | The diagram: `dot -Tsvg workflow.dot -o workflow.svg` |
