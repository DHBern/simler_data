# Relation types, as this edition uses them

How a variant place between Simler's prints is classified. The rule cascade
(`textalign/io/variant_rules.py`) decides the mechanical cases; a model
proposes the rest and a person confirms. Both work from these definitions, so
a change here changes what the model is told — and invalidates its cache.

The bullet list below is read into the model's prompt as it stands.

- punctuation: the readings differ only in punctuation: the virgule (/), comma, colon, full stop, an apostrophe (ſein / ſein')
- orthographic: one word in another graphic form: u/v (vnd / und), i/j (iedoch / jedoch), long s, case, superscript e or a diacritic (aͤ / ä), word division and hyphenation (zuͦ erligen / zuͦerligen)
- spelling: one word spelt otherwise, same grammatical form: a doubled letter (auff / auf), ck/k, th/t, dt/t, tz/z, ß/s, y/i, aw/au and ew/eu (vertrawen / vertrauen), an h or a letter placed otherwise (ruͦh / rhu)
- grammatical: the same word in another form: case, number, tense, person, mood, gender, any other ending, in a name too (gelangen / gelanget, des / dem, rechten / rechter, Pilati / Pilatus); and an e or n added or dropped at the end of a word, where it could be an ending (weis / weise, Herꝛen / Herꝛn)
- lexical: a different word or wording, another formation of a word too (figur / gestalt, nimmermehr vertrawe / glaube nicht, Nachtigalchen / Nachtigallen)
- transposition: the same words in another order
- repetition: a word written twice
- uncertain: the place cannot be classified with confidence, or the alignment pairs readings that do not correspond
- other: a printing or transcription error (ſlimmet / ſtimmet), a number that differs, or none of these
- if the difference could change the word or its form, it is not orthographic or spelling
- if a place differs in several ways, give the type that weighs most: lexical, then grammatical, then the others
