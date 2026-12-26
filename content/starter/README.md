# Starter words

The starter words: `nl-5000.json` holds about 5000 of the most common Dutch words (4,930 after the review), each with its part of
speech, a short English meaning and an example sentence. One entry of `words`:

```json
{
  "rank": 155,
  "word": "huis",
  "pos": "noun",
  "article": "het",
  "gloss": "house, home",
  "sentence": "…",
  "translation": "…",
  "mark": [4, 8],
  "tatoeba": 1234
}
```

`gloss` is the word's main meaning, and the sentence shows it. A word with a second common
meaning has `second`, with its English, its dictionary sense (`sense`, also the key of its card,
e.g. `bank~a-bank-financial-institution`), and its own sentence, translation and `mark`. It gets a
card of its own one level after the word. A `second` that is a noun has its own `article`
(_de blik_, look, but _het blik_, tin). It has none when the dictionary gives that meaning no single
article, and a meaning that is no noun never has one (_stuk_, broken). When Wiktionary does not have that sense, it is added to
the dictionary (`server/nlp/src/vuurtoren_nlp/added-senses-nl.json`). `mark` is where the word
stands in the sentence (UTF-16 offsets), `tatoeba` the sentence's id on tatoeba.org (none for
sentences written for the list). How the list is made (ranking, filters, glosses, sentences) is in
[algorithms](../../docs/dev/algorithms.md), "Starter words"; how to build it is in
[For developers](../../docs/dev/README.md).

## License and sources

The list is licensed under [CC BY-SA 4.0](../LICENSE), because the sources below are:

- **Word frequencies**: [wordfreq](https://github.com/rspeer/wordfreq) 3.1.1 by Robyn Speer
  (code Apache-2.0; its data CC BY-SA 4.0), Zenodo, https://doi.org/10.5281/zenodo.7199437. Its
  Dutch data include SUBTLEX-NL (Keuleers, Brysbaert & New, 2010; freely available data, credited
  as its authors ask), OpenSubtitles 2018 (via OPUS), Wikipedia, ParaCrawl, Google Books Ngrams,
  news, Reddit and Twitter.
- **Meanings, parts of speech and articles**: [Wiktionary](https://en.wiktionary.org), the free
  dictionary, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (and GFDL),
  extracted by [Wiktextract](https://github.com/tatuylonen/wiktextract) and distributed by
  [Kaikki.org](https://kaikki.org). Meanings are shortened. Per-entry authorship is in the
  Wiktionary page histories.
- **Example sentences and their translations**: [Tatoeba](https://tatoeba.org), under
  [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) (some sentences CC0),
  unmodified. Each sentence's author is on `https://tatoeba.org/sentences/show/<tatoeba>`.
- **Lemmas and parts of speech in context**: spaCy `nl_core_news_md` 3.8.0.
