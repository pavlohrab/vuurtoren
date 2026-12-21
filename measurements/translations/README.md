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
  committed. Every command that loads the set needs them (see News below).
- `runs/<setting>/`: one translation run per named setting (`mt_bench.py run`).
  `translations.jsonl` holds one row per sentence (the English the app shows, the model's
  output before the plausibility check, whether that check rejected it, and the time per
  sentence). A run of one half replaces only that half's rows. `run-<split>.json` holds the
  timing of the last run of that half and what its English depends on: CPU and its
  instruction sets, CTranslate2 version and compute type, threads, setting, a hash of each
  model file, the commit, and the paths changed since that commit (`dirty_paths`, without
  the run files under `measurements/`). `translations.jsonl` holds
  English of the news, so it is not committed either.
- `runs/baseline/speed-test.json`: the speed baseline for Stage 2, three timed
  `run --split test` runs of the baseline with their median and the limit (1.5 times the
  median).
- `runs/<setting>/paired-<split>.json`: a paired speed check (`run --paired`). The baseline
  and the setting run back-to-back over the same half, after one untimed batch of that half
  so the baseline does not pay the engine's set-up alone. The setting passes when its
  wall-clock `total_s` is at most 1.5 times that baseline's. It records both totals, the
  1-minute load average before the pair, and any item whose baseline English differs from
  `runs/baseline`. The baseline's rows of the pair are not written.

- `rubric.md`: the judging rubric and its version.
- `judge-cache.jsonl`: every verdict by judge, rubric version and a hash of the Dutch and
  English, so a judge judges a pair once. The first verdict stands; judging again means a new
  judge name or rubric version. It holds no sentence text, but reasons may quote words of a
  sentence that is not from the news. For a sentence from the news the reason is left out
  (`null`) and kept in `judge-reasons.local.jsonl`, which is not committed.
- `runs/<setting>/judge-<judge>.jsonl` and `summary-<judge>.json`: one verdict per sentence
  with the judge's name and the rubric version, and the totals (acceptable share, mean of the
  lowest score, sentences with `complete` 2 or less, rejected, not yet judged) overall, per
  half, source, length band and level, and for the Vuurtoren article alone. `refs/` holds the
  same for the human reference English. News rows have no reason here either.
- `runs/<setting>/rater-<rater>.jsonl`: the calls of a rater pass (acceptable or not, and a
  short note; no note on a news sentence).
- `checks/`: the candidate checks that would flag a bad English (`mt_bench.py checks`, code in
  `server/nlp/scripts/mt_eval/candidates.py`), with the English of one run and one judge's
  acceptable call as the label. `fit.json` holds each check's threshold, fitted on the build
  half: the grid point with the highest recall that flags at most 5% of the acceptable
  sentences. `scores.json` scores those thresholds once on the test half under the fixed
  kept-rule. A check passes with a recall of at least 15% at a false rate of at most 5%, the
  kept checks together may flag at most 8% of the acceptable sentences, and the round trip is
  kept only when it adds 10 points of recall. Gate 3 kept none.
  The round trip needs the English to Dutch model. `fetch_mt_model.py --pair en-nl` fetches
  the pinned `opus-mt-en-nl` (opus-2019-12-04) to `server/nlp/data/mt-en-nl`, which is not
  committed (or to `--output`), and `VUURTOREN_MT_EN_NL_DIR` points at it. It is for development only and is not a data pack.
- `ai/<model>/`: AI English for the sentences of the test half and the Vuurtoren article that
  a kept check flags or the model rejects (`mt_bench.py ai`). The AI English comes from a
  translating subagent. No provider call is wired, so `ai` refuses to run when
  `MT_AI_API_KEY` is set. The translate job goes to
  `ai-jobs/<job>/`, `ai --merge` writes `english.jsonl` (not committed) and the judge job
  `judging/<job>-judge`, and `judge-merge` writes the verdicts here. `summary.json` gives the
  AI acceptable share on those sentences, which English the judge rates higher where both
  are flagged, and the acceptable share of the English shown, offline alone and with the
  fallback, for the test half and the article. On the baseline no check was kept and no
  sentence was rejected, so nothing went to the AI.
- `judging/<job>/`: `job.json` and `key.json` (which run and sentence each blind id stands
  for) for the controller, and one folder per judge with its batches, prompts and answers. Not
  committed, since the batches hold the news text.

Sentences are cut with the app's analyzer, so each one is what the app sends for
translation. Words are counted the way the app counts them (running words, no punctuation).
Duplicates were removed on lower-cased text.

## The mix as built

| Source                               | Short | Medium | Long | All |
| ------------------------------------ | ----- | ------ | ---- | --- |
| Wikipedia article Vuurtoren          | 11    | 27     | 11   | 49  |
| Stories (A1 15, A2 20, B1 25, B2 46) | 75    | 15     | 16   | 106 |
| News                                 | 43    | 16     | 15   | 74  |
| Starter list                         | 40    | 0      | 0    | 40  |
| Tatoeba                              | 27    | 30     | 80   | 137 |
| All                                  | 196   | 88     | 122  | 406 |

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

| Source                                             | Build | Test |
| -------------------------------------------------- | ----- | ---- |
| Wikipedia article (17 paragraphs: 8 build, 9 test) | 25    | 24   |
| Stories (30 texts: 14 build, 16 test)              | 51    | 55   |
| News (31 texts: 15 build, 16 test)                 | 39    | 35   |
| Starter list                                       | 20    | 20   |
| Tatoeba                                            | 70    | 67   |
| All                                                | 205   | 201  |

By length the build half has 98 short, 42 medium and 65 long sentences, the test half 98,
46 and 57.

## References

Tatoeba and starter sentences carry human English (`ref_kind: "human"`). Story sentences
carry the story's own English (`"story"`). The article and the news have none: the news
English is offline machine translation.

## Judging

No API is called. The judges are Claude Code subagents: Sonnet judges the runs, Haiku judges
the same items to compare, and Fable judges only Pavlo's blind 40 and the close calls at a
gate. Judge names carry the model version (for example `sonnet-<version>`), so a newer model
is a new judge. `mt_bench.py judge-batch` writes the batches of a job, 25 sentences each,
shuffled with the seed 20261220 under opaque ids, so a judge cannot tell which setting made an
English. Each judge gets only the pairs it has not judged, and the same Dutch and English from
two settings once. For each batch it writes the prompt that the subagent gets word for word.
`--ids` limits a job to a list of sentences, such as the key of Pavlo's blind sheet for Fable. `mt_bench.py judge-merge` checks each answer file
against the rubric's shape and merges the valid ones. `mt_bench.py judge-agree` gives the
agreement on acceptable or not between two judges, or between a judge and Pavlo (target 85%).

A rater job (`judge-batch --rater`) asks a subagent only for the question of Pavlo's sheet,
acceptable or not as its own call, with an optional short note. It gives no scores and no
score rule. `judge-merge` writes these calls to `rater-<rater>.jsonl`, and they never go into
the judge cache.

No provider output is committed except the judges' verdicts and reasons and the raters'
calls and notes, which we made with our own Claude Code subagents. We read the provider's
terms on 20 December 2026: the
[Commercial Terms](https://www.anthropic.com/legal/commercial-terms) (effective 17 June 2025) and the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective 8
October 2025) both assign the outputs to the customer, and the
[Usage Policy](https://www.anthropic.com/legal/aup) (effective 8 December 2026) does not
limit publishing them. Neither lets outputs train a model. Which of the two terms covers the
account the subagents ran under is still to confirm. The stand-in AI English for later stages will come from a
Sonnet subagent given the app's own `translateSentences` prompt (numbered lines, 40 a batch),
and stays local like the run English.

```
cd server/nlp
uv run python scripts/mt_bench.py judge-batch --job baseline-build-1 --run baseline \
    --split build --judges sonnet-<version>,haiku-<version>
# the controller passes each judging/<job>/<judge>/prompt-NNN.txt to a subagent
uv run python scripts/mt_bench.py judge-merge --job baseline-build-1
```

The judges are checked on 40 sentences of the test half, rated blind. `mt_bench.py sheet --round <n>` picks
them with a fixed seed, each source and length band in turn, and never one from an earlier
round. It writes `agreement/round-<n>/key.json` (the ids in entry order), `pairs.json` (a hash
of each Dutch and English) and `sheet.html`, which shows news text and so is not committed.
`--rewrite` rebuilds only the page from an existing key and refuses when the English has changed. Pavlo's download goes to
`pavlo.local.json`, which is not committed either. `mt_bench.py agree --round <n>` writes
`pavlo.json` from it with no note on a news sentence, and `agreement.json` with each judge's
agreement with those labels and the agreement of every pair of judges. The judges are every
judge file of the run except the passes of a label kept in a `superseded-*/` folder of the
round; `--judges` names them instead. It refuses when the run no longer shows
the English that was rated, so a later baseline made on another machine or build, such as
the AMD one, goes to a separately named run.

Round 1 was not rated by Pavlo. Fable rated it in two rater passes (`judge-batch --rater`,
jobs `round1-rater-1` and `round1-rater-2`, seeds 7101 and 7102, raters `fable-rater-1` and
`fable-rater-2`). `mt_bench.py rater-label` made `pavlo.local.json` from them: an entry is
acceptable only when both passes say so, and the entries they split on are listed under
`disagreements`. The label names its source in `rater` ("fable (2 passes, direct acceptable
call)") and its passes in `passes`; `agreement.json` gives the passes' agreement with each
other and leaves them out of the judges.

An earlier stand-in, `fable-human-1` and `fable-human-2` (jobs `round1-human-1` and
`round1-human-2`), is superseded. Those passes ran the judge prompt, whose rule makes
acceptable follow the scores, so they were not a direct call. Their files stay in
`runs/baseline/` (`judge-fable-human-*.jsonl`, `summary-fable-human-*.json`) and their label
and agreement in `agreement/round-1/superseded-fable-human/`. To reproduce round 1's
`agreement.json`:

```
cd server/nlp
uv run python scripts/mt_bench.py agree --round 1
```

## Licences and attribution

This folder is CC BY-SA 4.0. The Tatoeba sentences in it stay CC BY 2.0 FR.

- Wikipedia: "Vuurtoren", Dutch Wikipedia, by Wikipedia contributors, revision
  [70390584](https://nl.wikipedia.org/w/index.php?title=Vuurtoren&oldid=70390584)
  ([history](https://nl.wikipedia.org/w/index.php?title=Vuurtoren&action=history)), licensed
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). We kept only the running
  text and cut it into sentences. Translations of these sentences made here are CC BY-SA 4.0
  too.
- Tatoeba: sentences from [Tatoeba](https://tatoeba.org), CC BY 2.0 FR. Each item's id holds
  the sentence id (`tatoeba:<id>`); the sentence and its authors are at
  `https://tatoeba.org/sentences/show/<id>`. Starter items whose licence names a Tatoeba number
  are Tatoeba sentences too.
- Stories and the starter list: Vuurtoren's own, CC BY-SA 4.0.
- News: only ids are committed (`news:<date>/<slug>:<n>`, the n-th sentence of that item).
  The feed gives no licence, so its text stays out of the repository.

## News

News text is never committed. Loading the set reads it from `sources/news/`, or from the
folder given with `--news-cache`, and fetches a missing day file from `data.vuurtoren.app`
while the feed still publishes it. So every judged run, sheet and agreement check needs the
cache. When a day is in neither place the command stops and names the cache folder; it never
drops the news items. A copy of the eight day files of the set is in
`.plan/notes/translations/news-cache/` in the main checkout: copy them into `sources/news/`
or pass that folder with `--news-cache`.

## Rerun

```
cd server/nlp
uv run python scripts/mt_bench.py testset --wiki-revision 70390584 \
    --out ../../measurements/translations \
    --sentences-db ~/.local/share/app.vuurtoren.desktop/nlp-data/sentences-nl.sqlite
```

With `sources/` in place this rebuilds the same files. The published feed keeps about eight
days, so on another machine the news items need the copy of the cache (see News).

A run with the app's model:

```
cd server/nlp
VUURTOREN_MT_DIR=~/.local/share/app.vuurtoren.desktop/nlp-data/mt-nl-en \
    uv run python scripts/mt_bench.py run --setting baseline --split all
```
