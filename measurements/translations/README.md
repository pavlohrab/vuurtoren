# Translation test set

Dutch sentences for measuring how well the app translates a sentence. Built by
`server/nlp/scripts/mt_bench.py testset` on 20 December 2026.

## Files

- `testset.jsonl`: one sentence per line, with its source, level, word count, length band
  (short up to 10 words, medium 11 to 20, long 21 and more), half (`build` or `test`), its
  place in its document, and a reference English where one exists.
- `paragraphs.jsonl`: the paragraphs of every document the sentences come from, used as
  context.
- `sources/vuurtoren-nlwiki-70390584.txt`: the running text of the Wikipedia article.
- `sources/news/`: the news day files, cached on the machine that built the set. Not
  committed.
- `runs/<setting>/`: one translation run per named setting (`mt_bench.py run`).
  `translations.jsonl` holds one row per sentence (the English the app shows, the model's
  output before the plausibility check, whether that check rejected it, and the time per
  sentence). A run of one half replaces only that half's rows. `run-<split>.json` holds the
  timing of the last run of that half and what its English depends on: CPU and its
  instruction sets, CTranslate2 version and compute type, threads, setting, a hash of each
  model file, and the commit. `translations.jsonl` holds
  English of the news, so it is not committed either.

Sentences are cut with the app's analyzer, so each one is what the app sends for
translation. Words are counted the way the app counts them (running words, no punctuation).
Duplicates were removed on lower-cased text.

## The mix as built

| Source | Short | Medium | Long | All |
| --- | --- | --- | --- | --- |
| Wikipedia article Vuurtoren | 11 | 27 | 11 | 49 |
| Stories (A1 15, A2 20, B1 25, B2 46) | 75 | 15 | 16 | 106 |
| News | 43 | 16 | 15 | 74 |
| Starter list | 40 | 0 | 0 | 40 |
| Tatoeba | 27 | 30 | 80 | 137 |
| All | 196 | 88 | 122 | 406 |

Every sentence of the article is in the set. The stories give 90 sentences by level, the
news 60 sentences from the eight published days of 13 to 20 December, the starter list 40
(13, 13 and 14 from ranks 1 to 1000, 1001 to 2500 and 2501 to 5000), and Tatoeba 60 of 8 or
more words, half of them 15 or more. Then every long sentence of the B2 stories and the news
was added, and long Tatoeba sentences until 30% of the set was long. Tatoeba and starter
sentences that the app would split into more than one sentence were left out. The random
draws use the seed 20261220.

The two sentences from the design that the app got wrong are in the article:
`vuurtoren:70390584:5` (the "dagmerk" sentence that looped) and `vuurtoren:70390584:6` (the
"verdwenen" sentence with no translation). Both are in the build half.

## The split

The halves were fixed before any translation was made or judged. Sentences go to a half in
groups: a story or news text whole, the article one paragraph at a time, and each Tatoeba and
starter sentence on its own. Each group takes its half from its own hash,
`sha256("mt-split-2026-12-473" + group)` (first byte even: build), so adding or removing
sentences later never moves a sentence whose group is already in the set. The salt was
picked once, before any result, as the one of `mt-split-2026-12-0` to `-999` that came
closest to even halves overall and by length band, source and level (`mt_bench.py testset
--pick-salt`, which now refuses to run once `runs/` holds a result). The paragraph that holds the two sentences above goes to build whole.

| Source | Build | Test |
| --- | --- | --- |
| Wikipedia article (17 paragraphs: 8 build, 9 test) | 25 | 24 |
| Stories (30 texts: 14 build, 16 test) | 51 | 55 |
| News (31 texts: 15 build, 16 test) | 39 | 35 |
| Starter list | 20 | 20 |
| Tatoeba | 70 | 67 |
| All | 205 | 201 |

By length the build half has 98 short, 42 medium and 65 long sentences, the test half 98,
46 and 57.

## References

Tatoeba and starter sentences carry human English (`ref_kind: "human"`). Story sentences
carry the story's own English (`"story"`). The article and the news have none: the news
English is offline machine translation.

## Licences and attribution

This folder is CC BY-SA 4.0. The Tatoeba sentences in it stay CC BY 2.0 FR.

- Wikipedia: "Vuurtoren", Dutch Wikipedia, by Wikipedia contributors, revision
  [70390584](https://nl.wikipedia.org/w/index.php?title=Vuurtoren&oldid=70390584), licensed
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). We kept only the running
  text and cut it into sentences. Translations of these sentences made here are CC BY-SA 4.0
  too.
- Tatoeba: sentences from [Tatoeba](https://tatoeba.org), CC BY 2.0 FR. Each item's id holds
  the sentence id (`tatoeba:<id>`); the sentence and its authors are at
  `https://tatoeba.org/sentences/show/<id>`. Starter items whose licence names a Tatoeba number
  are Tatoeba sentences too.
- Stories and the starter list: Vuurtoren's own, CC BY-SA 4.0.
- News: only ids are committed (`news:<date>/<slug>:<n>`, the n-th sentence of that item).
  The feed gives no licence, so its text stays out of the repository. Loading the set reads
  the text from `sources/news/` or fetches the day file from `data.vuurtoren.app`.

## Rerun

```
cd server/nlp
uv run python scripts/mt_bench.py testset --wiki-revision 70390584 \
    --out ../../measurements/translations \
    --sentences-db ~/.local/share/app.vuurtoren.desktop/nlp-data/sentences-nl.sqlite
```

With `sources/` in place this rebuilds the same files. The published feed keeps about eight
days, so on another machine the news items can be filled only while their days are still
published.

A run with the app's model:

```
cd server/nlp
VUURTOREN_MT_DIR=~/.local/share/app.vuurtoren.desktop/nlp-data/mt-nl-en \
    uv run python scripts/mt_bench.py run --setting baseline --split all
```
