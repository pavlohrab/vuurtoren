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

The halves were fixed before any translation was made or judged. Within each source and
length band, the sentences are sorted by `sha256("mt-split-2026-12" + id)` and take build and
test in turn. The two sentences above count toward the build half of their group. The build
half has 207 sentences and the test half 199.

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
