# How Vuurtoren works (no AI key needed)

This page follows a Dutch sentence from the moment the text comes in, through the reader and into Practice, and then to your cards. It also covers AI and sync. Each section names the code behind the rules, and the studies behind the decisions are numbered and listed in [References](#references).

## In plain words

Take the sentence _Ik bel je morgen op_ (“I'll call you tomorrow”). The language server (section 2) joins _bel_ and _op_, so the reader looks up _opbellen_. From your flashcard reviews and your answers in the app, Vuurtoren estimates how likely you are to remember each word, and it uses that estimate to decide where you might need help.

On each page the reader marks a few new words worth learning. When **New words to learn per 150 words** is set to **Auto**, it compares the words you looked up with the words it expected you not to know. It marks one more when you looked up far fewer, and one fewer when you looked up as many or more. In Cloze mode some words you know become blanks, and your answers decide which words become blanks next. Later, Practice can bring a word back in a different sentence.

The [worked example](#6-worked-example-ik-bel-je-morgen-op) walks through the numbers for _opbellen_, from the reader into Practice.

Contents

1. [Getting a text in](#1-getting-a-text-in)
2. [Reading the Dutch](#2-reading-the-dutch)
3. [What you know](#3-what-you-know)
4. [The reader](#4-the-reader)
5. [Practice](#5-practice)
6. [Worked example: "Ik bel je morgen op."](#6-worked-example-ik-bel-je-morgen-op)
7. [Your cards](#7-your-cards)
8. [Where AI is optional](#8-where-ai-is-optional)
9. [Sync](#9-sync)
10. [Where the Dutch rules live](#10-where-the-dutch-rules-live)
11. [References](#references)

---

## 1. Getting a text in

**In short.** A text comes in from a web address, a PDF or a photo. Each kind has its own way in, and after that one clean-up step repairs the text the same way for all of them. Text from a photo or a scan can be checked word by word before it is imported.

### 1.1 Web addresses, PDFs and photos

| Input            | How                                                                                                                                                                             | Numbers                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **URL**          | `trafilatura` extracts the main article (no comments, no tables, precision mode) (`extract_url.py`). Only public IP addresses are fetched.                                      | ≤ 5 redirects, 10 s timeout, ≤ 5 MB, needs ≥ 40 characters of text                             |
| **PDF**          | Text layer through PDFium (`pdf.py`), judged page by page. A page whose text layer is missing, nearly empty or not Dutch is read by OCR; the other pages keep their text layer. | ≤ 300 pages, ≤ 60 of them OCR'd; OCR when a page has < 40 letters/digits or < 70 % Dutch words |
| **Photo / scan** | Page clean-up, then RapidOCR (`straighten.py`, `rapid.py`, `ocr.py`). See below.                                                                                                | PDFs rendered at 300 DPI                                                                       |

**Text layer check.** A PDF page keeps its text layer when it has at least 40 letters and digits and at least 70 % of its words (the first 300 words of two or more letters) are Dutch words in the server's lexicon: wordfreq (Zipf ≥ 2, see 2.1), the dictionary, simplemma, or a two-part compound of known words. Pages with fewer than 12 words are not judged by that share. Real Dutch pages score 0.97 to 1.0; broken font encodings and poor scanner OCR layers score 0.1 to 0.45. Without an OCR engine only a whole-file scan (< 25 letters/digits per page) asks for OCR. Course import uses the same check.

**Page clean-up** (`straighten.py`, OpenCV). The clean-up only changes the geometry of the page. It does no binarization and no contrast change, so a flat, straight scan comes out unchanged, pixel for pixel. There are three steps, and each is skipped when it would change nothing:

1. **Page in a photo.** The largest bright or edge-bounded four-sided shape covering at least 20 % of the image is the page. It is cut out and warped to a rectangle, unless it is an upright rectangle filling more than 85 % of the image (a scan or tight crop).
2. **Deskew.** The rotation between −10° and +10° that makes the rows of dark pixels sharpest (horizontal projection profile, 0.5° then 0.1° steps) is applied when it is at least 0.5°.
3. **Dewarp.** Text lines are traced (dark pixels smeared sideways into line blobs, the center of each blob per column), and one smooth polynomial surface is fitted to how far they bend. When the 90th-percentile line bends by at least a third of a line height, every column is shifted up or down to make the lines straight. This flattens the curl of a book page near the spine.

**Recognition.** RapidOCR runs the PaddleOCR PP-OCRv6 _small_ models on ONNX Runtime (CPU). A detection model finds the text lines, and a text-direction model turns upside-down lines. The multilingual recognition model then reads each line, with Dutch diacritics (ë, é, ï) and a box and score per word. Pages are scaled to at most 2000 px on the long side. The models ship inside the `rapidocr` package (about 30 MB), so OCR works offline from the first start. OCR reads Dutch only. Without the `ocr` extra (the `-slim` image) the OCR endpoints answer 503 and `/health` reports `"ocr": false`.

**Reading order** (`rapid.py`). RapidOCR returns lines top to bottom across the page, so a recursive XY cut puts them in reading order. A region is split at horizontal gaps of at least 0.9 line heights (paragraphs, boxes), and otherwise at vertical gutters of at least one line height (columns). Two columns are read one after the other. Three or more columns, or a label column narrower than 20 % of the region, are taken as a table and read row by row.

**Lost spaces.** The recognition model sometimes drops a space. A token is split after sentence punctuation before a capital (`woning.De`), after `?` or `!` before a letter, after a digit before a capitalized word (`3Fietsen`), and around a short Dutch function word when the token is not a word itself and the rest is (`Komtu` → `Komt u`). There is no compound guess, so real compounds stay whole.

**Benchmark** (`server/nlp/scripts/ocr_bench.py`). The test set is six pages of a scanned A2 textbook, with a reading text, a word list, exercises, a menu table and a grammar table, 1,685 words transcribed by hand. Each page is also made into two synthetic phone photos, one tilted with uneven light and blur, and the same with a page curl. The table gives the word error rate (WER), the character error rate (CER), the WER ignoring word order (bag), and seconds per scanned page on one CPU thread. The page clean-up itself takes about 0.2 s.

| Variant                | Scans WER / CER / bag | Photos WER / CER / bag | Curled WER / CER / bag | s/page |
| ---------------------- | --------------------- | ---------------------- | ---------------------- | ------ |
| Tesseract 5, raw image | 24.7 / 21.0 / 3.7 %   | 37.9 / 30.0 / 16.3 %   | 48.8 / 36.5 / 20.0 %   | 1.4    |
| Tesseract 5, cleaned   | 24.7 / 21.0 / 3.7 %   | 28.4 / 24.4 / 17.9 %   | 35.5 / 31.4 / 21.4 %   | 1.4    |
| RapidOCR, cleaned page | 4.8 / 2.5 / 1.7 %     | 5.4 / 2.6 / 2.1 %      | 8.1 / 5.2 / 2.4 %      | 6.7    |

The Tesseract rows are for comparison only, because Vuurtoren does not use it. Most of its scan errors are reading order in tables and word lists, and on photos it loses whole boxes of text. The PP-OCRv5 Latin recognition model scored about the same as the bundled PP-OCRv6 model (4.4 / 2.9 / 1.2 % on scans) but missed one accent and needs a separate download.

### 1.2 Repairing the text

After PDF and OCR extraction, `cleanup.py` repairs the text:

- It normalizes Unicode, expands ligatures (`ﬁ` → `fi`, `ĳ` → `ij`), turns typographic quotes into ASCII, and removes soft hyphens and zero-width characters.
- **Headers and footers.** A line in the first or last 2 lines of a page is removed when it repeats (digits ignored) on at least half of the pages, and on at least 2 pages. Bare page numbers (`12`, `- 12 -`, `Pagina 3`, `iv`) are always removed.
- **De-hyphenation.** `woor-` + `den` → `woorden`. `Noord-` + `Amerika` stays hyphenated, because a capital follows. `land-` + `en tuinbouw` keeps the suspended hyphen.
- **Re-flow.** Hard-wrapped lines are joined into paragraphs. For OCR text without blank lines, a line that ends a sentence and is shorter than 60 % of the longest line (when that line is at least 40 characters) ends a paragraph. A paragraph that continues across a page break is merged.

### 1.3 Which OCR words get flagged

After a photo or scanned page is recognized, you can check the text before it is imported. Vuurtoren underlines the words that may be misread (`ocr_review.py`). A word is flagged when:

- **The OCR engine was unsure.** Its score for the word is below 70 (out of 100). The scores separate right from wrong words only weakly (at 70, about 1 % of correct words get a flag), so most misreads are caught by the lexicon instead.
- **It is not a Dutch word.** It is not in the word-frequency list (Zipf ≥ 2, see 2.1), the dictionary or simplemma, and it does not split into two common words (`fietsenstalling`). A capitalized word in mid-sentence is treated as a name and is not flagged unless a fix is found or the engine was unsure. Numbers and short all-caps abbreviations are never flagged.
- **A hyphenation went wrong.** Two halves joined at a line end make no word, or a word stayed split (`groen-` … `ten`) when the halves together make one.
- **It is a rare short word that looks like a very common one.** For example `ln` next to `in`, or `dc` next to `de`.

**Suggestions** come from the mix-ups that print OCR typically makes: `rn` ↔ `m`, `cl` → `d`, `vv` → `w`, `l` / `I` / `1` / `i`, `0` → `o`, `ij` ↔ `y` / `ii`, `fi` ↔ `fl`, `c` ↔ `e`, accents (`e` → `é` / `ë`), a stray hyphen inside a word, and a lost space (`eenhuis` → `een huis`). Vuurtoren applies up to two of these to the word and keeps only results that are real Dutch words. The most common come first, and a candidate needing two changes ranks a little lower than one needing a single change. Suggestions that are far rarer than the best one are dropped. When the first letter itself was misread (`Iand`), the fix is capitalized only at the start of a sentence (`land`, or `Land`).

Each flag carries its position in the text and its box on the page, so the review screen can show the enlarged scan of the word next to the suggestions. Nothing is changed unless you accept a suggestion, type a fix, or press "Accept all suggestions".

---

<a id="2-dutch-analysis-nlp-service"></a>

## 2. Reading the Dutch

**In short.** Before you read a text, the language server splits it with spaCy into sentences and words. It finds the dictionary form of every word and what kind of word it is, and it puts separable verbs back together, so _bel … op_ is read as _opbellen_. The meanings come from a dictionary built from open data, and a small translation model translates every sentence. All of this runs on your computer or on the Vuurtoren server you sync with. No AI provider sees the text unless you turn on **English from AI** (section 4.12).

Vuurtoren's **language server** (`server/nlp`, in Python) analyzes texts and Anki headwords with the same pipeline.

### 2.1 The spaCy pipeline

Each text is split into tokens. Each token gets a part of speech, morphology, a dependency relation, a sentence number, a lemma with alternatives and a word frequency. A particle split off its verb also gets a link to the verb (`particle_of`).

`nl_core_news_md` (spaCy's medium Dutch model) does tokenization, tagging, parsing and a first lemma. Word frequency is the **Zipf** value from the `wordfreq` package, for the lemma, or for the surface form when the lemma is unknown (`server/nlp/src/vuurtoren_nlp/freq.py`). About 7 is very common and 1 is rare. Punctuation, numbers and symbols are not words (`is_word = false`).

**Numbers.** Up to 200,000 characters per text (`models.py`). The web app sends long texts in chunks of at most 40,000 characters, cut at paragraph breaks (`chunkText` in `apps/web/src/services/liveTexts.ts`).

### 2.2 Choosing the lemma

spaCy knows context (`staat` → `staan` as a verb) but sometimes invents non-words (`betekenissen` → `betekeniss`) or leaves inflected forms alone (`ontdekten`). A dictionary has no context and mangles base forms (`kat` → `kater`). `choose_lemma` in `pipeline.py` combines the two:

1. If spaCy's lemma equals the surface form, is a real word, and the morphology says the token is **not inflected** (infinitive, plural present, singular noun), keep it.
2. Otherwise ask the dictionary. The dictionary is the Kaikki/Wiktionary _forms_ table when it is installed, which is POS-aware, otherwise `simplemma`. A dictionary lemma for a noun or adjective that is _longer_ than the surface form is rejected as noise.
3. The dictionary lemma replaces spaCy's when spaCy's lemma is not a real word, when spaCy left an inflected token unchanged, or when the token is inflected and Kaikki lists lemmas that exclude spaCy's or include a more frequent one (`regeert`: `regeren`, not `regeeren`).
4. Otherwise spaCy's lemma stays primary, and the dictionary lemma is kept as an **alternative lemma**.

Some extra alternatives are added for matching only, never as the primary lemma: `bepaalde` → `bepaald`, `katten` → `kat`, fused particles (`aangelopen` → `aanlopen`), and diminutives (`huisje` keeps `huisje` as an alternative to `huis`). Guessed alternatives survive only if they are real headwords.

A sentence-initial capital that spaCy tags as a proper noun ("Katten zijn …", "Bel me") is re-read. With the dictionary, a plural-noun reading wins, then a verb reading. A bare singular noun rarely starts a sentence.

### 2.3 Separable verbs and te-forms

Dutch splits verbs: _Ik **bel** je morgen **op**_ is a form of _opbellen_. The pipeline joins them (`_lemmas` in `pipeline.py`, with particle lists in `nl.py`). There are 39 separable particles (`aan`, `af`, `bij`, `door`, `in`, `mee`, `op`, `uit`, `terug`, `weg`, …).

- **(a) Parser-attached particles.** A token with dependency `compound:prt` is joined to its head verb: `op` + `bellen` → `opbellen`. The verb's lemma becomes `opbellen`, `bellen` becomes an alternative, and the particle is linked to the verb.
- **(a2) Noun-like particles** (`deel`, `plaats`, `kennis`, `waar`, `teleur`, `gade`) within three tokens after the verb: `nam deel` → `deelnemen`, but only if spaCy or the dictionary already proposed that verb.
- **(b) te-infinitives.** `in te stellen` → `instellen`, `waar te nemen` → `waarnemen`.
- **(c) Clause-final particles the parser missed.** `Trek een warme trui aan.` adds `aantrekken` as an alternative of the finite verb (not as the primary lemma).
- **Stranded prepositions are not particles.** If an R-pronoun (`er`, `daar`, `hier`, `waar`, or compounds like `waarop`) comes earlier in the sentence, the final preposition belongs to it: _Waar wacht je op?_ does not produce _opwachten_.
- spaCy sometimes invents a particle that is not in the text (`bel` → `terugbellen`). A particle that the surface form does not start with is removed.
- **Only real verbs are joined.** The parser often marks a word as a particle when it isn't one. In _Dat moet weg_ it would join _moet_ and _weg_ into _wegmoeten_, a verb that doesn't exist, and in _Eerst deed zijn vinger pijn_ it would make _pijndoen_. So a join is kept only when the joined verb is a real word: in the dictionary, or in the OpenTaal word list, the free Dutch spelling list (`_joinable` in `pipeline.py`). Then _Dat moet weg_ stays _moeten_, and its dictionary meaning "must go" fits the sentence. Without any dictionary, the parser's join stays. OpenTaal is there because English Wiktionary misses many common separable verbs, such as _meegeven_, _wegblijven_ and _instromen_; `scripts/build_compound_verbs.py` keeps the 58,000 verbs the check needs.
- **Circumpositions are not particles.** In _Ze ging naar hem toe_ the word _toe_ belongs to _naar_, not to the verb, so it is _gaan_ and not _toegaan_. The same holds for _om … heen_, _door … heen_, _op … af_, _van … af_, _van … uit_ and _achter … aan_, when the first word comes at most four words before and no verb sits in between (`_circumposition`).
- **One particle per verb.** In _Zijn moeder helpt hem met zijn broek uit en zijn pyjama aan_ the parser hangs both _uit_ and _aan_ on _helpt_. A verb has one particle, so two mean a verb was left out (_uit(doen)_, _aan(doen)_). Neither is joined, and the lemma stays _helpen_. A circumposition word doesn't count here.
- **A past tense read as present.** The parser sometimes calls a plural past tense a present (_Ze pleegden een overval_, _wierpen_). A plural present looks like the infinitive, so it would keep its own form as the lemma. So a plural present must be a verb with meanings of its own in the dictionary (_lopen_, _weten_). When its only entry says "inflection of plegen", it is a past tense and gets _plegen_ (`_past_read_as_present` in `pipeline.py`).

### 2.4 Dictionary glosses by part of speech, and de/het

The English meanings come from the **Kaikki.org extract of English Wiktionary** (CC BY-SA), built into a local SQLite file by `scripts/build_dictionary.py`.

- Each entry keeps at most 5 distinct glosses, each cut to 160 characters (`dictionary.py`).
- The app puts entries whose part of speech matches the token first. spaCy's `NOUN` matches Wiktionary `noun`, `VERB`/`AUX` match `verb`, `ADP` matches `prep`/`postp`, and so on (`KAIKKI_POS` in `apps/web/src/services/liveDictionary.ts`). _Gang_ the noun and _gaan_ the verb get different meanings.
- Senses that only point at another word ("plural of …", "inflection of …") are dropped. In the word inspector, place-name senses ("a village in …") are dropped too.
- **Your Anki card's gloss always comes first.** The inspector shows up to 6 meanings, and the word sheet has them all.
- **The sentence picks the one meaning the reader shows** (`packages/core/src/nl/contextGloss.ts`). The sentence is translated and aligned (2.5, 2.6), and the meaning whose English shows up in that translation wins, from the Anki gloss and the dictionary senses, or the aligned English itself when it is confident and none of them fits. When a meaning fits, the page shows it the way the sentence says it: in _zegt de burgemeester_ the gloss is "says", not "to say, to tell". Without a fit it shows one meaning, the first, never a list. For small words the grammar decides before the translation: a possessive, _ze_ or _zij_ as the subject ("she" or "they", by the verb), and the pronoun _het_ or _'t_, which is "it" while the article stays "the".
- Possessives ("zijn hond" is "his dog") come from a small grammar table, and names and diminutives count as their own words. Without a translation, it is the Anki gloss, or else the first real dictionary sense for that part of speech.
- **de/het**: Wiktionary sense tags `neuter` → `het`, `masculine`/`feminine`/`common-gender` → `de`, both → `de/het`. The article from your Anki headword (`de fiets`) takes precedence over the dictionary.

**Limits.** Without the dictionary file, glosses fall back to your Anki glosses only, and lemma choice falls back to `simplemma`. Wiktionary coverage of rare and very new words varies.

### 2.5 Offline sentence translation (OPUS-MT)

Every sentence gets a machine translation. It is shown in the word inspector, saved with a new Anki card as `SentenceTranslation`, and shown beside each sentence in Side by side (section 4.7).

The model is Helsinki-NLP `opus-mt-nl-en`, run with CTranslate2 on the CPU, with weights stored as int8 (converted from the original Marian release by `scripts/fetch_mt_model.py`) and beam size 4 (`server/nlp/src/vuurtoren_nlp/translate.py`). It is a small neural MT model (about 85 MB, the `mt-nl-en` data pack) that runs offline. It is not a chat model and never sees anything but the sentence.

**Numbers.** Input up to 1024 subword tokens, output up to 512. Per request: at most 64 texts, 2,000 characters each, 20,000 characters in total (`models.py`). On `/translate/align` and `/translate/pairs` the total also counts the English an item brings. Only Dutch → English. Without the model the app shows no translation and no error.

### 2.6 Words the dictionary does not have

Dutch builds new words from old ones: with affixes (`woord` + `-loos` = `woordeloos`, "wordless") and by writing compounds as one word (`souvenirwinkel`). When a word has no dictionary entry, Vuurtoren builds its meaning from its parts. When that fails, it takes the English the word became in the translation of its sentence.

**Which meaning wins.** Vuurtoren tries the sources in this order and takes the first that gives a meaning (`Dictionary.lookup` in `dictionary.py`, and the app adds the sentence):

1. a dictionary entry, for the word or a form of it;
2. a diminutive or plural of a known noun (`vriendinnetje` → `vriendin`);
3. a derivation;
4. the sentence, when its alignment is confident;
5. a compound;
6. a less confident alignment.

A confident alignment beats a compound guess because on the test set below it is right far more often (29 of 33, against 11 of 48 on the same words). A derivation loses to a compound only when the compound's parts are plain dictionary words and its head already contains the suffix. So `berglandschap` is `berg` + `landschap`, not `bergland` + `-schap`, and `brandgevaarlijk` is `brand` + `gevaarlijk`. When nothing at all resolves, a derivation of a compound is tried (`vastgoedmakelaar` + `-ster`).

**Derivations** (`server/nlp/src/vuurtoren_nlp/derive.py`). Each affix knows which bases it takes and how to say the result in English:

| Affix                 | Base                       | Result     | English                                                       |
| --------------------- | -------------------------- | ---------- | ------------------------------------------------------------- |
| `-loos`               | noun                       | adjective  | `woord` → wordless                                            |
| `-baar`               | verb stem                  | adjective  | `werken` → workable                                           |
| `-lijk`               | noun, adjective, verb stem | adjective  | `bitter` → bitterly; verb: `-able`                            |
| `-ig`, `-erig`        | noun, adjective, verb      | adjective  | `poeder` → powdery                                            |
| `-achtig`             | noun, adjective            | adjective  | `spin` → spider-like                                          |
| `-vormig`             | noun                       | adjective  | `ster` → star-shaped                                          |
| `-isch`               | noun                       | adjective  | `symfonie` → symphonic                                        |
| `-heid`               | adjective, participle      | noun (de)  | `eerlijk` → honestness                                        |
| `-iteit`              | adjective                  | noun (de)  | `origineel` → originality                                     |
| `-ing`                | verb                       | noun (de)  | `boeken` → booking                                            |
| `-er`, `-aar`         | verb                       | noun (de)  | `stotteren` → stutterer                                       |
| `-ster`               | verb stem, agent noun      | noun (de)  | `ontwerpen` → female designer                                 |
| `-schap`              | noun                       | noun (het) | `eigenaar` → ownership                                        |
| `-dom`                | noun, adjective            | noun (het) | `paus` → popedom                                              |
| `on-`                 | adjective, participle      | adjective  | `beschermd` → unprotected                                     |
| `her-`                | verb, noun                 | same       | `schrijven` → rewrite                                         |
| number + noun + `-ig` |                            | adjective  | `tweehandig` → two-handed, `dertienjarig` → thirteen-year-old |

`ver-`, `be-` and `ont-` change a verb in ways that cannot be guessed, so they are never split off: a base that starts with them must be a dictionary verb. Diminutives (`-je`, `-tje`, `-pje`, `-etje`, `-kje`) are resolved through the noun they come from, which may itself be a derivation or a compound.

Dutch changes the spelling of a base when a suffix follows, so a base is looked up with those changes undone. They are a linking `e`, `s`, `en` or `er` (`woord-e-loos`, `verkeer-s-loos`), an undoubled consonant (`rott-ig` → `rot`), a long vowel written single in an open syllable (`slap-e-loos` → `slaap`, `drie-tal-ig` → `taal`), and `v`/`z` for `f`/`s` (`slav-en-dom` → `slaaf`). Before a suffix that starts with a vowel, a verb base is the infinitive minus `-en` (`lez-er` → `lezen`). Before a consonant it is the present stem (`lees-baar` → `lezen`). Bases may be derived themselves, two levels deep (`on-` + `verdedigen` + `-baar` → undefendable).

A word can often be read in more than one way. Every reading that resolves gets a score, and the highest wins. The score is the length of its base, minus 1 for an inflected base, 3 for a derived base, 6 for a compound base and 1 for a linker. The base's English is its first one-word sense (`"without feeling; numb"` → numb), and English spelling rules form the result (`use` → usable, `happy` → happiness, `stop` → stopping, `translate` → translator). Suffixes are never compound heads, so `woordeloos` is not read as `woord` + `loos` (the plural of `loo`).

**Compounds** (`compound.py`). A dynamic-programming search tries every split into 2 or 3 dictionary parts, with optional linking elements `s`, `e`, `en`, `er` between them. Each split is scored as the sum of `len(part)²`, minus costs, so fewer and longer parts win. A head without an entry may be a derivation (`schoenen` + `poetser`).

| Rule                               | Value                                                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Minimum word length                | 7 letters (3 parts: 10)                                                                                                                                          |
| Minimum part length                | 3 letters (an inflected head: 4)                                                                                                                                 |
| Penalty per extra part             | 25                                                                                                                                                               |
| Linker cost                        | none 0, `s` 2, `e` 3, `en` 3, `er` 4                                                                                                                             |
| Head (last part)                   | noun preferred (cost 0; inflected 2); adjective 10; verb infinitive 15; never a suffix (`loos`, `lijk`, `baar`, `heid`, `schap`, `achtig`, `isch`, `dom`, `aar`) |
| Modifiers                          | nouns, adjectives or verb _stems_; prefixes like `ver`, `be`, `ont`, `aan`, `voor` are never modifiers                                                           |
| Capitalized words (possible names) | only split if ≥ 9 letters, exactly 2 parts of ≥ 4 letters, and a noun head                                                                                       |
| Dictionary lookups per word        | at most 400                                                                                                                                                      |
| Diminutives (`-je`, `-tje`, …)     | never split; resolved through the noun they come from                                                                                                            |

The compound takes the article of its head (`de souvenirwinkel` because `de winkel`). Its meaning is the English of each part, e.g. **souvenir shop**. Each part's English is its first sense of at most 3 words, and when no sense is that short, the Dutch lemma is used. A plural head is pluralized, and a female head comes first (`zwaardvechtster` → female sword fighter).

**Where a guess came from.** `/gloss` marks these entries with `origin` (`derivation` or `compound`) and `formed` (`woord + -loos`, `souvenir + winkel`). The word inspector shows the note after the meaning, small and muted: "wordless · from woord + -loos". In Gloss mode a guessed meaning is lighter and italic, with the note in its tooltip.

**The sentence** (`align.py`, `POST /translate/align`). The translation of the sentence can say what the word means there. OPUS-MT's decoder attends to the source subwords it is translating, and CTranslate2 returns that attention for the best translation. A target word belongs to the Dutch word when one of its subwords attends most to one of the Dutch word's subwords. Neighboring target words form runs. The run that gives the Dutch word the most attention wins, trimmed of articles, possessives, `to` and the like at its edges, and with at most 3 words. A word copied unchanged from the Dutch is not a meaning. Attention alone hardly separates right from wrong, so the word is also translated on its own, and the alignment is confident only when the two share an English word stem.

The app shows this meaning marked "in this sentence". A confident one comes before a compound guess, which then stays as the second meaning. After a derivation it is a second line, when it differs ("speechless · in this sentence"). A less confident one is used only for a word with no other meaning. Words the dictionary knows are never aligned. The alignment request also returns the sentence translation, so the inspector needs no second request. An item can bring its own English (`translation`). The words' English then comes from the model reading that English by forced decoding, as in section 4.7, and the answer's `source` is `given` instead of `mt`.

**Numbers.** A test set of 244 Dutch words without a dictionary entry (192 derivations, 51 compounds and derived compounds, 1 other), each in a Tatoeba sentence, with the English meanings that count as right (`server/nlp/tests/fixtures/meanings-nl.tsv`, `test_meanings.py`):

| Meaning from                                 | Right                                                      |
| -------------------------------------------- | ---------------------------------------------------------- |
| Compound splitting only (before derivations) | 8 / 244 (3 %)                                              |
| Derivations, then compounds                  | 156 / 244 (64 %): derivations 140 / 192, compounds 16 / 51 |
| All, in the order above                      | 194 / 244 (80 %)                                           |
| Sentence alignment, where confident          | used for 149 / 244 words, 132 right (89 %)                 |

The words were chosen because the dictionary misses them or the compound splitter glossed them badly, so the compound share is lower than on running text. Glosses for nouns + `-lijk` read oddly (`inzichtelijk` → insightly), and a base whose first dictionary sense is not the one used in the word gives the wrong meaning (`herverkiezen` → reprefer).

### 2.7 A second parser: SyntaxDot

On a server the parse comes from SyntaxDot<sup>1,2</sup> (`server/nlp/src/vuurtoren_nlp/syntax.py`), because it makes fewer mistakes than spaCy. SyntaxDot only runs on Linux with an Intel or AMD processor. The desktop app on Linux can download it; on Windows, macOS and ARM servers the parse comes from spaCy. Settings → Your devices → Advanced → Server status says which one is in use. With SyntaxDot, the Sentence tab (4.8) built 59 of 62 random sentences from Tatoeba and the stories right (95%, checked by hand). On 793 harder test sentences it matched 86% of the answers with SyntaxDot and 77% with spaCy, and some of those answers are wrong themselves. Both measurements are in the messages of commits `cf71cd63` and `a6f2885a`, and the 793 sentences are not in the repository.

SyntaxDot also gives a lemma, and the server uses it as one more candidate (`syntax_lemma` in `pipeline.py`). It replaces ours only when ours has no dictionary entry of its own (geheug, not a word, becomes geheugen; schiep becomes scheppen, not schapen), or for a verb when ours is not a verb at all. Otherwise it is an alternative the matcher also tries. Things we do on purpose stay: a split verb joined to its particle (dichtdoen), a diminutive (broertjes), a participle used as a word (volgende). On the stories and the 793 test sentences, 27,866 words, it changed 33 lemmas (0.12%). We read all 33, and they were right or acceptable. It needs the dictionary and SyntaxDot, so only the server does it.

### 2.8 Grammar detectors

Vuurtoren looks for grammar in your texts, things like inversion or the perfect tense, and underlines it with a one-line explanation and a link to the grammar topic. It only marks something when it is sure about it, because a wrong mark would teach you the wrong thing.

On the server this is `POST /grammar`, which underlines the tokens involved in each construction (`server/nlp/src/vuurtoren_nlp/grammar.py`). In the app the marks show up in the reader and under each word in the word panel, and every mark links to its topic in Grammar (63 topics, from A1 to C1).

Explicit grammar teaching helped more than implicit teaching in a meta-analysis, d = 1.13 against 0.54<sup>3</sup>. There, explicit teaching means explaining the rule, with practice. A mark gives a one-line rule, and the topic page it links to explains the rule with examples. Most topic pages also have a Practice button with exercises for it, shown once the topic has enough sentences (5.7).

Each detector reads one analyzed sentence: part of speech, morphology (e.g. `VerbForm=Part`, `Tense=Past`, `Degree=Cmp`), dependency relations (`nsubj`, `mark`, `aux`, `compound:prt`, …) and the separable-verb links from section 2.3. It never reads the raw text, so it also works on analyses that the app has already stored. A detector fires only when the parse and the word forms agree. One construction gives one hit, but a token may belong to hits of several topics. Some examples:

- **Inversion**: a finite verb in the main clause comes before its subject because something else stands first. It does not fire for questions, exclamations, quotations, or when a subject already stands in front (that is parse noise).
- **Subordinate clause**: a subordinating conjunction (`omdat`, `dat`, `als`, `toen`, …) with a subject after it and the finite verb at the end, where only the rest of the verb cluster may follow the verb.
- **Perfect tense**: finite `hebben`/`zijn` plus a past participle. Passives (`aux:pass`) are excluded, and `zijn` + participle only counts for verbs of motion or change (_gaan, komen, vallen, …_), because _is gesloten_ is usually a state.

**Topics the detectors find (47).** inversion · questions · subordinate clauses · separable verbs · perfect tense · modal verbs · imperfect (simple past) · future (`zullen`/`gaan` + infinitive) · reflexive verbs · `om … te` + infinitive · `te` + infinitive · adjective inflection (-e) · comparison · negation (`niet`/`geen`) · demonstratives · `er` (existential, quantitative, prepositional, place) · relative pronouns · de/het (diminutives are always `het`) · plural nouns · imperative · indirect speech · conjunctions (`en/maar/want/of`) · past perfect · conditional (`zou`) · conditional perfect · passive · impersonal passive · verb clusters · progressive (`aan het` + infinitive) · possessives · conditions without `als` · `er/daar/hier/waar` + preposition · position verbs (`staan`, `liggen`, `zitten`) · `laten` · fixed prepositions · the place of `niet` · inseparable prefixes · modal particles · object pronouns · personal pronouns · numbers · dates and time · present tense · prepositions · indefinite pronouns · adverbs · infinitive as noun.

**Detectors added in 0.4.8.** Each of these eight shipped only after at least 27 of 30 hits, drawn fresh from Tatoeba, were judged right by hand. Participles failed this check and has no detector.

- **Personal pronouns**: a subject pronoun from `subject_pronouns.txt` (`ik`, `wij`, `ze`, …) as the subject of a clause with a finite verb. `het` does not count when it stands in for a clause (_Het is leuk om te zwemmen_).
- **Numbers**: a cardinal or an ordinal written as a word (`drie`, `drieëntwintig`, `tweede`). `een` never counts, because it is nearly always the article, and numbers in digits are left out.
- **Dates and time**: clock times (`om half vier`, `kwart over twee`), the days and months in `days.txt` and `months.txt`, dates (`vijf mei`) and `'s avonds`. `twee uur` counts only after `om`, `tot`, `vanaf`, `rond`, `is` or `was`, since elsewhere it is a duration, and a capitalized day or month inside a sentence is a name.
- **Present tense**: a finite verb in the present tense that agrees in number with its subject. Auxiliaries, a verb with a participle or an infinitive under it, and a verb that opens a sentence that is not a question (a command) are left out.
- **Prepositions**: a preposition before its noun, name or pronoun. `daar … aan` and the other pronominal adverbs are their own topic.
- **Indefinite pronouns**: a word from `indefinites.txt` (`iemand`, `niets`, `alles`, `sommige`, …), with `alle` only as a determiner or a pronoun.
- **Adverbs**: an adverb from `topic_adverbs.txt`, or an adjective without an ending that says how the verb is done (_Hij rijdt snel_). The word must be written in letters, so an emoji or a digit never counts. It does not count after `zijn`, `worden`, `vinden` and the other verbs where the adjective describes the subject or the object, nor in `moeilijk te zeggen`.
- **Infinitive as noun**: an infinitive as the subject (_Zwemmen is gezond_), after `het` or after a preposition (`van het lezen`). Verb clusters, `aan het` + infinitive (the progressive) and an infinitive under a verb that takes a bare infinitive (`zullen`, `gaan`, `laten`, …) are left out. Without `het`, a plural noun is left out too: an -en form under a plural verb (_Flikken zijn …_), or one the sentence parse (SyntaxDot) reads as a plural noun (_bang voor flikken_, from _flik_). That second signal is there only where SyntaxDot runs (2.7).

**Frequent topics and the text level.** Four topics are found in at least 10% of the 97,108 Tatoeba sentences of 5 to 14 words: personal pronouns (47%), prepositions (32%), present tense (32%) and adverbs (13%). The next is indefinite pronouns, at 5%. A mark on nearly every sentence points out nothing, so these four never get a margin mark (`FREQUENT` in `apps/web/src/services/grammarLevels.ts`), and Practice grammar on the Grammar screen passes over them when it ranks topics by how often your texts have them. Until the mark rule is tuned for them, the other four new topics get no margin mark either, so every bundled story keeps the marks it had before (`NEW_IN_0_4_8`, `FOCUS_ONLY` in `grammarMarks.ts`). All eight show when you pick them under Show grammar. The four frequent topics also do not count toward a text's grammar level. That level is the first level that holds 80% of a text's grammar hits (`grammarLevel` in `textLevel.ts`), so every new detector moves it. Until the level rule is redesigned, it uses only the topics it used before 0.4.8, and all eight new topics are left out (`NEW_IN_0_4_8`, `OUT_OF_TEXT_LEVEL`). With this, every bundled story keeps the grammar level it had before.

**Topic pages.** The grammar topics a hit links to (`packages/content/grammar/nl/*.md`) follow the e-ANS (Algemene Nederlandse Spraakkunst) and Taaladvies, simplified for learners. Each topic lists its sources in a `sources` front-matter field, which is shown at the end of the topic page.

**Example cache** (`grammar_examples.py`, `GET /grammar/examples`). The Tatoeba sentence database is indexed by word, not by construction. So to find sentences "with an inversion", the detectors are run over sentences of 5–14 words, in a fixed pseudo-random order, and rare constructions turn up as early as common ones. Only the sentences whose ids are in `rules/nl/example_ids.txt` are used, and every one of them was read before it went on the list. Each request scans batches of 128 sentences until the topic has enough examples, the list is done or a 4-second budget is spent. Up to 400 examples per topic are cached, and the best (lowest difficulty score) are returned, 40 by default and up to 400 with `limit`. A topic session asks for up to 400, and the check behind its Practice button (5.7) asks for 10. An older server allows fewer, so on a 422 the app asks again for 40 and then for 10. It asks that server for the number that worked until the app restarts or connects to another server. Topics that share a detector send one request while it is on its way. The topic page shows 8. The cache is discarded whenever the detectors, the list or the number 400 change (it stores a hash of `grammar.py`, the files in `rules/nl/` and that number).

### 2.9 Word-form explainer

The explainer answers "Why is this word like this?" for any word in the reader, not only the ones a detector marked. `explainWord(tokens, index, { hits, article })` in `packages/core/src/reading/explain.ts` returns short plain-English notes, each with the id of its grammar page. When the word is a finite verb, it adds a word-order line. It runs in the browser on the stored analysis (lemma, POS, morph, and the dependency tree of the clicked word's sentence), so it needs no server call.

The inspector's "Grammar of this word" section (`apps/web/src/screens/reader/WordGrammar.tsx`) shows up to three notes and the order line. After them come the detector notes of topics the explainer did not cover. More lines and the topic rules sit under "More about this word".

**Rules** (spaCy features in brackets):

| Word                             | Notes                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finite verb, past (`Tense=Past`) | weak if the form is stem + -te/-de(n) and the ending agrees with 't kofschip (stems are compared after undoubling vowels/consonants and f→v, s→z: _woonde → wonen_, _leefde → leven_); otherwise irregular (strong). `zou` is explained by its role.                                                                                                                                      |
| Finite verb, present             | modals and _zijn/hebben_ get their forms; plural = infinitive; with the subject (`nsubj`, or the head's for aux/cop): _ik_ → stem; _jij/je_ after the verb → no -t; otherwise stem + -t, -dt when the stem ends in d, no extra t when it ends in t. No subject, first word, not a question → imperative. Every claim is checked against the form (a -t is only explained if it is there). |
| Separable verb                   | a particle (`compound:prt` or `particle_of`) gives "bel … op = opbellen"; the particle itself says which verb it belongs to.                                                                                                                                                                                                                                                              |
| Participle (`VerbForm=Part`)     | particle + ge + stem + -t/-d (weak, 't kofschip), -n (strong), irregular (-cht and others), no ge- after be-/ver-/ont-/her-/ge-; with its auxiliary: perfect (_hebben/zijn_, saying why: zijn for a change of place or state, hebben otherwise; movement verbs like _fietsen_ depend on a goal), past perfect, passive (`aux:pass`).                                                      |
| Infinitive                       | te / om … te (`mark`), modal + infinitive, zullen + infinitive (future), zou + infinitive (conditional), present gaan + bare infinitive (near future), laten + bare infinitive, zijn + aan het + infinitive (progressive, also on «aan» and «het»).                                                                                                                                       |
| Noun                             | diminutive (-je/-tje/-pje/-etje, always het), plural -en / -s / -'s / -eren, else de/het from the dictionary article or `Gender`.                                                                                                                                                                                                                                                         |
| Adjective                        | comparative (-er/-der), superlative (-st); before a noun: -e after a definite word or possessive, before a plural, before a de-word; no -e for a het-word with een/geen/no article or an -en adjective; after the verb or as an adverb: no ending.                                                                                                                                        |
| Pronoun                          | subject, object (after a preposition), possessive, reflexive (`Reflex=Yes`/`expl:pv`), relative, demonstrative, question word.                                                                                                                                                                                                                                                            |
| Others                           | er/daar/hier/waar + preposition (also split, from the detector hit), te/om, subordinating and coordinating conjunctions, articles, geen.                                                                                                                                                                                                                                                  |
| Word order (finite verb)         | subordinate (SCONJ `mark`) or relative clause (`acl:relcl`) → verb last; main clause: yes/no question, question word first, imperative, V2 (only subject words before the verb) or inversion (something else first, subject after the verb; a whole fronted clause is named as such). Coordinated or embedded clauses without a mark get no line.                                         |

**When a rule does not fire.** A rule fires only when the form agrees with the analysis. When it does not (a wrong lemma, a -t with _ik_, a lemma that is not an infinitive), the note is dropped, and the word gets just "lemma: part of speech". Adverbs, prepositions and conjunctions also get "words like this do not change form". Known parser errors still leak through: spaCy reads _De kinderen spelen buiten_ as separable _buitenspelen_, and gives _nagedacht_ the lemma _nadachten_ (the explainer then calls it an irregular participle of that lemma).

**Tests.** `explain.test.ts` checks 86 word/sentence pairs against analyses captured from the language server (`fixtures/word-grammar.nl.json`, 69 sentences). A web test checks that every linked topic id has a page.

---

<a id="1-your-words--learner-model"></a>

## 3. What you know

**In short.** To decide where you need help, Vuurtoren keeps an estimate of how likely you are to remember each word. It starts with your flashcard history and can update the estimate when you answer exercises in the app. The reader uses it to pick words to mark and to estimate how much of the text is familiar.

Your cards are the record of which Dutch words you know. There are two ways to keep cards. In **connected mode** they stay in your Anki decks, and in **native mode** Vuurtoren keeps its own cards (section 7). Both are read with the same rules. From them Vuurtoren builds a **learner model**: for every word it keeps a state (`unknown`, `seen`, `learning`, `known` or `ignored`) and a number. That number, `pKnown`, is the chance that you would recall the word right now. Reading your cards never changes them.

### 3.1 Finding your Dutch decks and fields

Vuurtoren works out which decks hold Dutch vocabulary, and which field of each note type holds the word, the example sentence, the English meaning and the sentence translation, so you don't have to set this up (`packages/anki/src/snapshot.ts`, `packages/anki/src/detect.ts`):

1. Every deck with at least 10 notes is sampled: up to 30 random notes per deck. Smaller decks are skipped unless you named them, or unless it is Vuurtoren's own target deck.
2. Field values are cleaned of HTML, `[sound:…]` tags, cloze markup and furigana (`packages/anki/src/clean.ts`).
3. Every cleaned value goes through language identification (`server/nlp/src/vuurtoren_nlp/detect.py`). This is a small naive-Bayes classifier over the `wordfreq` "small" word lists of 10 languages (nl, en, de, fr, es, it, pt, pl, and uk and ru after a Cyrillic-script check). Each word scores its log-frequency per language. A word missing from a list scores a floor plus a character-trigram estimate learned from that list, so rare words still count toward the right language. Only the first 400 characters are examined, and a result with confidence below 0.2 counts as "unknown language".
4. Per (deck, note type), each field gets statistics: the share of values detected as Dutch, the share detected as English, and the average number of words.
5. Fields are scored:

| Role                  | Must satisfy                                                                                                                            | Score                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Word field            | ≥ 30 % Dutch, average ≤ 4 words, present in at least half the sampled notes                                                             | Dutch share, +0.25 if the name looks like `word/woord/front/term/dutch/lemma/…`, −0.1 per average word above 3 |
| Sentence field        | ≥ 30 % Dutch, average ≥ 4 words, not the word field                                                                                     | Dutch share, +0.25 if the name contains `sentence/zin/example/voorbeeld/context`                               |
| Gloss (meaning) field | ≥ 30 % English, **or** a gloss-like name (`meaning/betekenis/translation/english/back/…`) with < 30 % Dutch and an average of ≤ 6 words | English share, +0.3 for a gloss-like name, −0.15 per average word above 4                                      |
| Sentence translation  | ≥ 50 % English, < 30 % Dutch, average ≥ 3 words, **and** the same number of sentences as the sentence field in ≥ 70 % of notes          | English share                                                                                                  |

6. A deck's **confidence** is the Dutch share of its word field, or the Dutch share of its sentence field when that is ≥ 0.8. (Single headwords are hard to identify; whole sentences are not.)
7. A deck is used when its confidence is ≥ 0.5, **or** when the same note type and word field reach ≥ 0.5 pooled over all decks that use it. Pooling rescues a themed deck full of loanwords like "de supermarkt".

**Limits.** This is sampling, so a deck with very few Dutch notes among many others can be missed. You can restrict or override the choice of decks. Headword fields longer than 200 characters are skipped (`snapshot.ts`).

### 3.2 From a card's headword to a key

Once the word field is found, its cleaned value (e.g. `de fiets`, `zich richten (op)`, `zij, ze`) is turned into a lookup key (`analyze_terms` in `server/nlp/src/vuurtoren_nlp/pipeline.py`):

- Alternatives are split on `,` `;` `|` and on `/`. A slash between two function words (`en/of`, `dan/wel`) is kept whole.
- Bracketed parts are removed. `(zich)` marks the word as reflexive. Everything after `-` or `=` (a gloss pasted into the word field) is cut off.
- A leading article is removed and remembered: `de`/`het` becomes the word's article. Fixed expressions such as `de facto` keep it. `het of de cement` accepts both genders.
- A leading `zich` is removed and marks the word as reflexive.
- **The key is the headword itself.** It is not lemmatized, because a vocabulary deck already lists citation forms, and lemmatizing an isolated word is unreliable (spaCy turns `vragen` into `vraag` and `geleden` into `lijden`). spaCy only supplies the part of speech.
- The other alternatives become **aliases**. They share the card's knowledge.

### 3.3 Key normalization

A key from a card and a key from a text must match, so they are normalized the same way. One rule is used everywhere, in TypeScript (`normalizeKey` in `packages/core/src/match.ts`) and in Python (`normalize_key` in `pipeline.py`). It applies Unicode NFKC, turns curly quotes and backtick into `'`, lowercases (not casefold, so `ß` stays `ß`), and trims whitespace.

### 3.4 How well you know a card

Each note's cards are turned into one memory snapshot and then into a state plus `pKnown` (`packages/anki/src/memory.ts`, `packages/core/src/memory.ts`):

- A note with several cards (forward and reverse) uses its **strongest card**: the one with the longest interval.
- New cards (never reviewed) are `unknown`, with `pKnown = 0`.
- Cards in (re)learning steps have an interval of minutes. They count as reviewed, with a tiny interval (at least 0.01 day).
- Recall probability `p` is computed in one of three ways, depending on what Anki provides:

| Data available                                                            | Formula                                                                                                                                                                                              |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FSRS stability `S` and last review time (AnkiConnect v1 API with FSRS on) | FSRS forgetting curve<sup>4</sup>: `R = (1 + F·t/S)^(−decay)`, with `F = 0.9^(−1/decay) − 1`, so `R(S) = 0.9`. The decay is 0.5 (`F = 19/81`) unless the card's preset has FSRS-6 parameters (below) |
| SM-2 (no FSRS) with last review time                                      | `p = 0.9^(elapsed days / interval)`: SM-2 has no recall target, so we assume about 90 % recall on the due date                                                                                       |
| No review time                                                            | `p = 0.9` if the interval is ≥ 21 days, else `min(0.9, interval / 21)`                                                                                                                               |

- The state follows from `p`:

| Constant                        | Value   | Meaning                                                                                                                 |
| ------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `KNOWN_THRESHOLD_DAYS`          | 21 days | A card is _mature_ when its interval is ≥ 21 days (Anki's own definition). We also count an FSRS stability of ≥ 21 days |
| `KNOWN_MIN_RECALL`              | 0.6     | A mature card is `known` only while `p ≥ 0.6`                                                                           |
| Anything else that was reviewed |         | `learning`                                                                                                              |
| Mature **and suspended**        |         | `known`, with `pKnown = max(p, 0.6)`: a suspended mature card usually means "I know this, stop showing it"              |

So a mature card that you have not reviewed for a year decays back to `learning`.

**FSRS-6 presets.** Anki 25.07 and later fit FSRS-6, which learns the decay as the 21st parameter of the deck's preset. Vuurtoren reads each deck's preset once with AnkiConnect's `getDeckConfig` and gives the cards with FSRS memory that decay (`presetDecay` in `packages/anki/src/memory.ts`, `snapshot.ts`). A preset without FSRS-6 parameters, or a failed request, keeps 0.5. A card with a stability of 30 days left for a year reads 0.51 with decay 0.5, which is `learning`, and 0.67 with the FSRS-6 default 0.1542, which is still `known`.

**Vuurtoren's own cards are read the same way.** `nativeWordEntries` in `packages/db/src/cards.ts` gives the learner model the same per-word facts an Anki snapshot gives (section 3.5). It takes each note's strongest card and reads it with `classifyCard`, from its FSRS stability, the time of its last answer and the decay of the parameters in use. So **known** means stability ≥ 21 days and recall ≥ 0.6 now, and a suspended mature card stays known. A word added with **Add to my words** is `learning` with `pKnown = 0.2` until its card is first answered, as in connected mode. Manual marks and app evidence apply on top as in sections 3.6 and 3.7.

**Limits.** A preset with FSRS on that was never optimized has no FSRS-6 parameters stored, so its cards keep decay 0.5, while a recent Anki schedules them with the FSRS-6 default. Such cards read lower here than in Anki. The SM-2 estimate is an approximation, not Anki's own retrievability.

### 3.5 Merging decks

If the same key comes from several notes (two decks, a forward/reverse pair, or an alias), the **strongest evidence wins**, in the style of AnkiMorphs (`mergeKnowledge` in `packages/core/src/memory.ts`). States rank `ignored > known > learning > seen > unknown`. Between equal states, the higher `pKnown` wins. The first gloss, article and example sentence found for the key are kept. A sentence translation is only kept when the sentence and translation fields have the same number of sentences, so a half-translated field cannot mislead.

### 3.6 Your own marks

What you do in the app is stored as events in Vuurtoren's local database, never as edits to Anki's history. So a word's state can come from several places, and `composeWord` in `packages/db/src/projections.ts` picks the effective one in this order:

| Priority | Source                                                                        | State and `pKnown`                                                                                                     |
| -------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1        | Manual mark in the app (latest one wins, by clock)                            | known: `max(Anki pKnown, 0.95)` · learning: Anki's value if Anki also says learning, else 0.3 · ignored: 1 · seen: 0.1 |
| 2        | Anki snapshot                                                                 | as computed above                                                                                                      |
| 3        | A note that Vuurtoren added or moved forward, which Anki has not reviewed yet | learning, 0.2                                                                                                          |
| 4        | You only looked the word up in the reader                                     | seen, 0.1                                                                                                              |

"Follow your Anki card" removes the manual mark. It is stored as an empty mark, so the latest-wins rule still works when events sync out of order.

**App evidence** (section 3.7) can raise rows 2–4, and words Vuurtoren only knows from your answers. It never overrides a manual mark.

### 3.7 Learning in Vuurtoren (app evidence)

Your answers inside Vuurtoren update the same learner model the reader and the Words list use. Mastering a word in Practice, filling it into reader blanks or answering it in a book exercise raises it, even before it has a card. Your cards stay the record of known words. App evidence never makes a word `known` and never lowers what your cards say.

**Signals** (`packages/core/src/evidence.ts`, `packages/db/src/projections.ts`):

| Event                         | Where                                                                    | Counts as                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExerciseAnswered`            | every practice exercise, except in a grammar topic session               | 1 correct or 1 wrong for the word's key                                                                                                                          |
| `ClozeAnswered`               | the first answer per reader blank and page visit                         | 1 correct (0.5 after a letter hint), or 1 wrong (also when the hints revealed the whole word)                                                                    |
| `BookExerciseAnswered`        | a marked book item, with the word keys it tests                          | 1 correct or 1 wrong per key (the bracketed lemma hint, else the answer's words that are unit or learner-model words; none for sentence building and open tasks) |
| `ExerciseAnswered` ("Use it") | the other words of a sentence you wrote, as the AI provider checked them | 0.5 correct per word used right, 1 wrong per word used wrongly                                                                                                   |

The projection `word_evidence` keeps four things per (language, key): the weighted correct count `c`, the wrong count `w`, the time of the newest answer, and whether it was correct (a tie goes to "wrong"). Sums and maxima do not depend on the order events arrive in, so replays and late arrivals give the same table. At read time, with the current clock:

```
pApp = 0.8 · c / (c + w + 1) · 0.5^(days since the newest answer / 30)     (× 0.5 if the newest answer was wrong)
```

| Base state (after the manual mark, Anki, pending note, lookups) | Effect of app evidence                                                                                                                                                                                           |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| manual mark (any)                                               | none: your explicit choice wins                                                                                                                                                                                  |
| `known`, `ignored`                                              | none: app evidence never demotes                                                                                                                                                                                 |
| `learning`                                                      | `pKnown = max(base, pApp)`                                                                                                                                                                                       |
| `unknown`, `seen`, or nothing                                   | `pKnown = max(base, pApp)`; the state becomes **`learning`, shown as "Learning (in Vuurtoren)"**, when `c ≥ 3`, the newest answer was correct and `pApp ≥ 0.5`. A word met only in exercises is otherwise `seen` |

| Constant                   | Value | Why                                                                                                                                          |
| -------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_MAX_P`                | 0.8   | below "known" (mature Anki cards and manual marks reach 0.9+), inside the range of words that can become blanks at the start, 0.6–0.99 (4.4) |
| `APP_HALF_LIFE_DAYS`       | 30    | evidence fades if you stop answering; the card's schedule takes over                                                                         |
| `APP_LEARNING_MIN_CORRECT` | 3     | one lucky answer is not learning; the +1 in the formula caps a single correct answer at 0.4                                                  |
| hinted blank weight        | 0.5   | same as the blank credit (section 4.5)                                                                                                       |

So three unaided correct answers today give `pKnown = 0.6`. The word then counts as "Learning (in Vuurtoren)", counts 0.6 toward coverage (4.3) and can become a blank. Two months later, with no new answers, it is back to its card's state with `pKnown ≈ 0.15`. Nothing is written to Anki, so to make the word a card, use Add to Anki or Learn next in Anki.

**Limits.** The `pApp` formula has the shape of performance factors analysis<sup>5</sup>, but its constants are chosen, not fitted. Its half-life stays 30 days however many answers a word has, while in half-life regression it grows with practice<sup>6</sup>. Reading a word without looking it up is not evidence.

Practice FSRS states are kept separately for scheduling exercises (section 5.1), and only right/wrong feeds the learner model. In native mode, blanks also reach the word's card (section 7.5.1).

### 3.8 What Vuurtoren writes to Anki

Vuurtoren reads your Anki decks, but it only writes to Anki when you press a button for one word. Every note it writes gets a tag, so you can find and undo it in Anki's browser. In native mode Vuurtoren writes nothing to Anki, and the same buttons act on its own cards instead (section 7.5).

The buttons are in `packages/anki/src/actions.ts` and `packages/anki/src/note.ts`.

| Button                    | Shown when                          | What happens in Anki                                                                                                                                                                                                                                                          | Tag                  |
| ------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **Add to Anki**           | the word is not in your decks       | A note of type **Vuurtoren Word** (fields: Word, Gloss, Sentence with the word in bold, SentenceTranslation, Source) in the target deck, `Vuurtoren::Nederlands` by default. No duplicate within that deck.                                                                   | `vuurtoren` (+ `nl`) |
| **Learn next in Anki**    | the card is new (even if suspended) | The card is unsuspended and moved to the front of its deck's new queue. Other cards are not shifted, which would force a full sync. Needs AnkiConnect's v1 API.                                                                                                               | `vuurtoren::reading` |
| **Mark known**            | any state, or not in Anki           | (Adds the note first if needed.) Unsuspends the card and sets its interval to a random 21–35 days (`setDueDate "21-35!"`), so it reads back as mature, and therefore known. A card due later than 21 days keeps its date, and a longer interval is not shortened (`"21-35"`). | `vuurtoren::known`   |
| **Follow your Anki card** | after a manual mark                 | Nothing in Anki. Only the app-side mark is removed.                                                                                                                                                                                                                           | none                 |

Vuurtoren **never** answers cards, writes review history or changes FSRS parameters, and it touches cards you study only through Mark known. Practice, blank and book-exercise results stay in Vuurtoren, where they feed the learner model (section 3.7).

All four buttons go through one shared command layer with one key rule (`wordKey`). The layer is `addWordToAnki` in `packages/anki/src/profile.ts`, and `studyWordFirst`, `studyWordsFirst`, `markWordKnown`, `resetToAnkiState` and `setAppWordState` in `packages/anki/src/commands.ts`. Until Anki has reviews for an added or moved card, the reader treats the word as `learning` with `pKnown = 0.2` (section 3.6).

---

<a id="3-reading"></a>

## 4. The reader

**In short.** With the text analyzed and your words known, the reader splits the text into pages of about 150 words. On each page Vuurtoren checks every word against what you know and marks about three new words worth learning. Those are common words, and if possible ones that come back later in the text. In Gloss mode the words you don't know get a translation below them, and in Cloze mode some words you already know become blanks. How many new words a page gets follows how your last pages went (section 4.6).

### 4.1 Pages

A text is read page by page. A page is about 150 words and never cuts a sentence. Sentences are added to the current page until one of these happens (`packages/core/src/reading/segment.ts`):

| Cut when …                                                                 | Threshold                           |
| -------------------------------------------------------------------------- | ----------------------------------- |
| the page is full                                                           | ≥ 150 words                         |
| the next sentence would overshoot, and the page is already half full       | > 1.33 × 150 words, and ≥ 0.5 × 150 |
| there is a paragraph break (a blank line), and the page is two-thirds full | ≥ 0.67 × 150 words                  |

A very long sentence stays whole, so a page can be longer than 150 words.

### 4.2 Word classification

On each page, every token gets a label for the reader (`packages/core/src/reading/classify.ts`):

1. Punctuation and other non-words → `nonword`.
2. The token is matched to a learner-model key (`matchToken` in `packages/core/src/match.ts`). The candidates are tried in this order: **contextual lemma** (`opbellen`), then **surface form** (`bel`, for decks that list inflected forms such as `kinderen`), then the **alternative lemmas** (`bellen`). The first key found in the model wins. Without a match, the key is the normalized lemma.
3. Proper nouns and numbers → `ignored` (`pKnown = 1`).
4. The key's state in the model gives the label: `known`, `learning`, `ignored`, or `new` (no entry, `unknown` or `seen`).
5. A **detached particle** (`op` in _bel … op_) copies its verb's label and key. It is not counted separately, so a separable verb counts once.

**Words without evidence.** A word with no card, no mark and no answer is `new`, and it still gets a `pKnown`:

- Small words (articles, pronouns, prepositions, auxiliaries and conjunctions: `DET`, `PRON`, `ADP`, `AUX`, `CCONJ`, `SCONJ`) get `pKnown = 1`, as in a coverage study that assumed all function words were known<sup>7</sup>. They are never blanked.
- Any other word gets a guess from its frequency (`frequencyPrior` in `packages/core/src/reading/prior.ts`), a Rasch model in which a word's difficulty comes from its frequency<sup>8</sup>: `pKnown = σ(b · (Zipf − Z_V))`. Here V is the sum of `pKnown` over the words with evidence, at least 100, and `Z_V` is the Zipf of the lemma at rank V (4.4). So a word as common as your V-th word is guessed at 0.5. The slope `b` is 1 logit per Zipf unit, near the top of the 0.52 to 1.07 fitted for meaning recognition in Dutch-speaking learners of English, French, German and Spanish<sup>9</sup>. V comes from your vocabulary size, and the guess is not fitted to which words have cards, because that depends on what you chose to study. With V = 1000, `Z_V` is 4.76, so a word of Zipf 6 is guessed at 0.78 and one of Zipf 4 at 0.32.

The guess counts for coverage. A guess of 0.9 or more also takes the word out of the page's new words, so it is not introduced, glossed or counted in a text's new words (`GUESS_KNOWN` in `plan.ts`, chosen, not fitted). A guess never makes a word `known` and never makes it a blank.

**Limits.** Multi-word deck entries (`op de hoogte`) are not recognized in the reader. The report tool `tools/anki-report` checks them, with a gap of up to 3 words. In one study, word frequency alone told which words a learner knew 78% of the time<sup>8</sup>, but in another it explained only a quarter of how hard words were<sup>10</sup>, so the guess is rough.

### 4.3 Coverage

Coverage says how much of a page or a text you know, as one number between 0 and 1.

**Coverage** = sum of `pKnown` over the counted words ÷ the number of counted words. Non-words, numbers, words you marked as ignored and detached particles are not counted. Names count as known, as the coverage studies count them<sup>11,12</sup>, and so do small words without evidence (4.2). A learning word with `pKnown = 0.4` contributes 0.4, not 1. Whole-text coverage is the word-weighted average over pages. Each coverage falls in a band (`bandOf` in `staircase.ts`, labels in `BAND_LABEL` in `packages/ui/src/CoverageMeter.tsx`). The screens show the percentage and not the label.

| Coverage | Band            | Label            |
| -------- | --------------- | ---------------- |
| ≥ 0.98   | comfortable     | Comfortable      |
| ≥ 0.95   | stretch         | Stretch          |
| ≥ 0.90   | challenging     | Challenging      |
| < 0.90   | veryChallenging | Very challenging |

### 4.4 The graded-reading planner

For each page, the planner (`packages/core/src/reading/plan.ts`) sorts the unknown words into those to **introduce**, new words worth learning now, and those to **gloss**, translated in passing. It also picks familiar words to hide as **blanks**, for active recall.

**Introduce or gloss.**

1. Collect the page's unknown words: label `new` and `pKnown < 0.5`, or below 0.9 when `pKnown` is a guess from frequency (4.2). Words that your cards already call `learning` are not "new", even when overdue.
2. Rank them by `(repeats on this page + ½ × repeats on the text's other pages) × Zipf frequency` (ties: more frequent, then alphabetical): a word that comes back later in the text is a better word to learn. Readers of a novel recalled the meaning of 55% of the words they met ten times or more, and of 7% of the words they met fewer times<sup>13</sup>.
3. Work out the **frequency floor** for your level. Words within about the next 3000 frequency ranks after your vocabulary size are worth learning now: `zipfFloor` is the Zipf of the lemma at rank vocabulary + `W`, clamped to [2.5, 5.0], where the window `W` is 3000 up to a vocabulary of 3000 and narrows to 1500 by a vocabulary of 6000 (`learningWindow`). Nation's graded reading moves on to the "next 1,000-word level"<sup>14</sup>, counted in word families, and the window is our own choice. A family is a word with its inflections and derived words, and the first 1,000 English families hold 6,019 word forms<sup>12</sup>.
4. Candidates are the words at or above the floor, then (to fill a larger budget) words between Zipf 3.0 and the floor. **Words below Zipf 3.0 (about lemma rank 13,500, or word-form rank 29,000, and beyond) are never introduced**, only glossed.
5. **Budget.** `B` new words per 150 words, scaled to the page: `max(1, round(B × words / 150))` when there is at least one candidate, so a short page gets fewer and a long page more. `B` defaults to 3. It comes from the **New words to learn per 150 words** setting (0 = none, a fixed number, or "auto", which follows how your last pages went; see 4.6).
6. The top candidates within the budget are `introduce`. Every other unknown word is `gloss`, which means it may get a translation in Gloss mode (section 4.5). Introduced words are highlighted and listed in the end-of-text word review, where you can add them to your cards. Glossed words are only listed there if you ask for them.

**The frequency floor in numbers.** Your vocabulary estimate is the sum of `pKnown` over known and learning words, at least 200 (`estimateVocabulary` in `staircase.ts`). It counts only the words the model has as known or learning, mostly the words in your cards, so words you know without a card are missing from it. It is a different count from V in 4.2, which also counts words you have only seen and is at least 100.

The vocabulary counts lemmas, so the floor reads lemma ranks (`lemmaZipf` in `packages/core/src/reading/lemmaZipf.ts`). Up to rank 4800 the Zipf at a rank is the median wordfreq Zipf of the starter list's words (7.2) within 100 ranks of 200, 400, … 4800, measured on 11 December 2026. Past it, a least-squares fit over the same list gives `8.50 − 1.29 · log10(rank)`. For example, the floor is 4.00 at a vocabulary of 1000 (lemma rank 4000) and 3.37 at a vocabulary of 8000 (rank 9500). The fit reads too high past rank 10,000. On a 15,000-lemma list that extends the starter list, the median wordfreq Zipf within 100 ranks is 3.08 at rank 12,500, 3.04 at 13,000 and 2.95 at 14,000, so Zipf 3.0 is near lemma rank 13,500.

**Blanks.**

| Rule                     | Value                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Max blanks per page      | ⌊number of sentences ÷ 2⌋                                                                                                              |
| Per sentence             | at most 1; never in the page's first sentence (you need context first)                                                                 |
| Sentence length          | ≥ 6 words                                                                                                                              |
| Word state               | `known` or `learning`, with `pKnown` from 0.99 down to the blank cut, the lowest recall a blank may have (0.6 at the start, 4.6)       |
| Excluded                 | function words (ADP, DET, PRON, CCONJ, SCONJ, AUX, PART, INTJ), names, numbers, detached particles, words of one letter                |
| Preference               | learning words first, then the shakiest recall: score = `(learning ? 1 : 0) + (1 − pKnown)`                                            |
| Nothing at the cut       | the best-known word between 0.6 and the cut, so blanks never run out                                                                   |
| Must have a meaning hint | a blank whose word has no gloss (your card or dictionary) is turned back into a normal word (`dropUnhintableClozes` in `liveTexts.ts`) |

If a verb is blanked, its detached particle stays visible.

**Assumed-familiar words.** A learner who starts the starter words at a later level (`starterFrom`, section 7.2; start level 3 skips ranks 1–1000) most likely knows the words below it but has no evidence for them, so Cloze would have nothing to blank. The planner option `assumedFamiliar` holds those keys, and a `new` word among them is treated as `learning` with `pKnown` 0.6 for the blank rules above. A word is left out when the learner ignored it or set it back to new, or when the page introduces it (`apps/web/src/services/assumedFamiliar.ts`).

Only the blank rules change. The word keeps its label and its place in coverage, and nothing is recorded because of the assumption. Answering the blank counts like any other blank (4.5).

### 4.5 Translations, blank hints and credit

**Translations dial** (`packages/core/src/reading/help.ts`). In Gloss mode, a dial from 0 to 1 decides which words get an inline translation:

| Dial value | Translated                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| ≤ 0.05     | nothing                                                                                                               |
| ≤ 1/3      | words you have not studied (`gloss`, `introduce`, and `new` words with `pKnown` below 0.5); default 0.25              |
| > 1/3      | also known and learning words whose `pKnown` is below `(dial − 1/3) / (2/3) × 0.95`, which rises to 0.95 at full dial |

When the dial picks fewer than two words on a page, the least-known learning words are translated too, up to two, so Gloss mode always looks different from Read (`glossTargets` in `help.ts`, `GLOSS_MIN` in `useReaderEnglish.ts`).

Blanks never get a translation from the dial, because they show their meaning as a hint instead. Read mode shows no translations (click a word to see its meaning). Cloze mode shows only the blanks' meanings.

**Blank hints and credit** (`packages/ui/src/Reader.tsx`, `apps/web/src/screens/readingSession.ts`). Each blank has a help ladder: meaning (tooltip) → first letter and length → first half of the word → reveal. Answers are compared case-insensitively after Unicode normalization. A missing accent (`een` for `één`) still counts, with a short note.

| Help used                       | Credit |
| ------------------------------- | ------ |
| none (the meaning hint is free) | 1      |
| first letter                    | 0.5    |
| half the word                   | 0.25   |
| revealed, or wrong              | 0      |

**Limits.** The English under a word is what glossing studies call an interlinear gloss. In a meta-analysis of 42 studies, only one study tested it, and it taught less than glosses in the margin. A gloss opened by a click, as in Read mode, taught 18 percentage points more of the unknown words than no gloss<sup>15</sup>. We know of no study that compares English above and below the word. The translations are in English, so for learners whose first language is not English they are second-language glosses, which help beginners less than glosses in their own language<sup>16</sup>.

### 4.6 How the reader adjusts

Vuurtoren makes the reading a little harder when it goes well and a little easier when it doesn't, with a staircase rule, which moves the difficulty one step at a time (`updateStaircase` in `packages/core/src/reading/staircase.ts`). An up-down rule like this only settles on a level when the answer it watches depends on the level it sets<sup>17</sup>. So your look-ups set the new words, and your blank answers set the blanks.

**What it sets.**

- **B** is the new-word budget of the planner, when the New words to learn per 150 words setting is "auto".
- **The blank cut** decides which words can become blanks (4.4).
- **T** is the target share of familiar words. Practice uses **T** when it filters candidate sentences by how many unfamiliar words they contain (`livePractice.ts`, `practice/lesson.ts`). **Simplify this part** aims for **T**, and Talk aims for `max(0.9, T − 0.03)`.
- None of these values changes which texts you are offered. Text choice is up to you, guided by the coverage band.

**New words and target coverage.** When you finish a page, Vuurtoren counts the words you looked up and the unknown words it expected on the page, the sum of `1 − pKnown`, guesses from frequency included (`expectedUnknown`). Both leave out blanks and words whose English is on screen, and a word tapped twice counts once. Vuurtoren waits until it has at least two pages and 10 expected unknown words between them (counted per 100 words of each page, summed). Then the ratio of look-ups to expected words decides, and the count starts again:

| Look-ups ÷ expected unknown words | Target coverage T        | New-word budget B |
| --------------------------------- | ------------------------ | ----------------- |
| **Hard**: 1 or more               | + step                   | −1                |
| **Easy**: below 0.3               | − step                   | +1                |
| between, or no look-up at all     | unchanged                | unchanged         |
| Bounds                            | [0.92, 0.99], start 0.98 | [1, 5], start 3   |

The step of T is 0.01 until the first reversal (the first time it changes direction) and 0.005 after it, because a step that is too small wastes many pages<sup>17</sup>. Learners in one study looked up 3.3 of 8 unknown words they did not need for the task<sup>18</sup>, so a ratio below 0.3 suggests the model underrates you. The ratios, the 10 words and the steps are chosen, not fitted. In simulation, waiting for 5 expected words kept B at a bound up to 23% of the time, and waiting for 10 at most 1.5%.

Reading without help goes well at about 98% known words, one unknown word in fifty<sup>19</sup>. Below that, understanding falls off gradually, with no clear cut-off<sup>7,20</sup>. With some guidance, learners can read academic texts from about 95%<sup>11</sup>. The default budget, three new words on a 150-word page, is 2% of the words. For texts meant for learning words, the words to look up or guess should stay well under 2%<sup>14</sup>. The top of the range, five, is about 3%. B counts only the introduced words, and the other unknown words on the page are glossed.

When one of the pages was read with the English on screen (Gloss), the result is never easy, because with the English there the Dutch word need not be processed<sup>15</sup>. It is hard only from a ratio of 1.5. In simulation, a Gloss reader who looked up 0.7 of the expected words reached B = 1 within 20 to 260 pages at a ratio of 1, and stayed at 2 to 3 over 300 pages at 1.5. Side by side shows the English of every word, so it has nothing to count and does not change B or T.

**Blanks.** The blank cut is the lowest recall of a word that may become a blank (4.4). It starts at 0.6 and follows your blank answers, one blank at a time, with Kaernbach's weighted up-down rule<sup>21</sup>. A right blank moves the cut down one step, to words you know less well, and a miss moves it up four steps, so the cut settles where 80% of blanks are right. A blank with credit c (4.5) moves it 4·(1 − c) − c steps. The step is 0.02 until the third reversal and 0.01 after<sup>17</sup>, and the cut stays in [0.5, 0.9]. Only blanks you answered or revealed count. The target of 80% is near the 85% that is best in theory for learning binary tasks<sup>22</sup>, and inside the 65% to 94% that worked about equally well for vocabulary<sup>23</sup>.

**Limits.** Learners look up only some of the words they don't know<sup>24</sup>, and some look up far more than they need<sup>25</sup>, so lookups are a rough signal. How often learners look words up also varies widely between people, from 9 to 177 clicks on one text, and more lookups did not mean more words learned<sup>18</sup>. B finds your level only if your look-ups follow how many new words a page has. When they don't, B drifts to a bound. In simulation, a reader who always looked up about 0.3 of the expected words reached B = 5 in about 16 pages. T can go down to 0.92, below the 95% the studies name for reading with guidance. With a dictionary or other help at hand, a slightly lower coverage is acceptable<sup>12</sup>, and in one small study learners reading at 90% coverage, who had the unknown words marked and guessed them, understood the text as well as those at 98%<sup>26</sup>.

### 4.7 Side by side: word pairs

The Side by side mode shows each sentence of the page with its English. Each Dutch word is paired with the English words it became, so pointing at _bel_ lights up _call_, and pointing at _rained_ lights up _regende_.

**Which sentences show their English.** There are three choices: Always (the default), Hard sentences, and Tap to show, which puts a "Show English" button on each sentence. A hard sentence is one whose coverage is below 0.85, as in section 4.3, over the sentence's counted words.

The app sends each sentence, the character spans of its words and the separable-verb links from section 2.3 (`server/nlp/src/vuurtoren_nlp/pairs.py`, `POST /translate/pairs`). The server translates the sentence with OPUS-MT (section 2.5) and keeps the decoder attention of the best translation. That attention says, for every English subword, how much it looked at each Dutch subword.

1. Dutch subwords are placed in the sentence by their characters and belong to the word they overlap. English subwords are placed in the translation the same way. English words are runs of letters and digits; a contraction is a word of its own (_I_ + _'ll_).
2. The two parts of a split separable verb form one group: _bel … op_ pairs with _call_ as one unit, and pointing at either part lights up both.
3. Each English subword points at the Dutch subword it attends to most. An English word belongs to the Dutch group most of its subwords point at. Punctuation is not paired.
4. A pair is one Dutch group with all the English words that belong to it. Its confidence is the mean attention those English subwords give to the group (0–1). Pairs below 0.4 are dropped.
5. A translation that fails the existing checks (`clean_source`, `clean_output`, `plausible` in `translate.py`: Dutch again, far too long, repeated sentences) is dropped: the sentence has no English and no pairs.

Results are cached per sentence on the server (256 sentences) and per page in the app.

Each answer also has `flags`, `["rejected"]` when the translation was dropped and `[]` otherwise. Gate 3 (December 2026) tried six checks that would flag a likely bad English on the test half of the measurement set. None caught 15% of the unacceptable translations, so none is kept (`mt_checks.py`). The six stay in `server/nlp/scripts/mt_eval/candidates.py` for measurement.

**English from an AI provider.** A text added with **English from AI** on (section 4.12) can store English from the AI provider. The server then pairs that English instead of its own. The given English is the decoder's forced prefix (CTranslate2 `target_prefix`), so the attention is the model reading that exact English. The offline model stays the default and works without AI.

**Precomputed for the bundled stories.** A story ships with its own English, one line per Dutch sentence, and the build pairs it once, exactly as the server would. `server/nlp/scripts/build_story_extras.py` (run by `check_stories.py --write`) takes every sentence of the story's bundled analysis, with its word spans, its separable-verb joins and the story's English. It sends them through the same `pair_texts` with forced decoding, and writes the pairs into `content/stories/stories.json` (per sentence `[Dutch word indices, English token indices, confidence]`, confidence to 2 decimals). It also writes the story's grammar hits from the same detectors (section 2.8).

The app (`storyPairs`/`storyGrammar` in `apps/web/src/services/stories.ts`) uses these first, without a request, as long as the text is the story's and its analysis is the bundled one. It maps the word indices to tokens with the same code as the server's answer (`livePairs.ts`), and only a sentence the bundle has nothing for goes to the server. So on a phone, or before the desktop's server is ready, a story's Side by side lights up the paired words, the structure view colors its pairs and notes the word order, and the reader shows its grammar marks.

The bundle records the analyzer version, the model pack (`mt-nl-en 2026.11.1`) and a hash of the pairing code (`extras`). The app ignores pairs and hits made for another analysis. The build is deterministic (beam 1, one batch per story).

**A pair as a word's meaning.** The word sheet shows the English a word is paired with as its meaning "in this sentence" (`pairText` in `packages/core/src/nl/pairText.ts`). A contraction is shown as it is written (_doesn't_), and half of one is left out. When the English words stand apart, the small ones go, so _does … know_ is _know_. What is left is the meaning if it is one phrase, or a verb with its particle (_pushed … back_) or its object (_make such a fuss_). A verb that is paired with an auxiliary alone gets no meaning from it, unless the auxiliary is its own English (_maak_ in _Ik maak me zorgen_ is not "am", _was_ is "was"). Any other pair is not a meaning, and the word keeps the meaning of its card or the dictionary. For a separable verb the dictionary's meaning stays first, and the pair's English is shown above it when it has two words or more and the sentence's English has none of the dictionary's meanings (`separableInSentence`): _Ik ga de straat op_ is _go out into_, and _opgaan_ is "to go up, ascend".

**Structure view.** Every pair gets its own color on both sides. The sentence also gets one note on its word order, when the grammar detectors (section 2.8) found something in it (`wordOrderNote` in `packages/core/src/reading/grammar.ts`). The note is picked in this order of preference: verb at the end after a subordinator, verb at the end of a relative clause, a split separable verb, a participle at the end (perfect tense), and verb second (inversion).

**Limits.** Attention is a soft signal. Small function words (_the_, _to_, _will_) often attend to a neighbor and join its pair, and an English particle may land on the wrong word (_ring **up** my mother_: _up_ goes with _mijn_). A Dutch word that no English word attends to stays unpaired (_er_, the _ge-_ participle when the model translated _heb gelezen_ as one verb). Idioms pair word by word, which can look odd. With AI English, the pairs come from the offline model reading a translation it did not write. On hand-checked sentences the pairs above 0.4 are mostly right, but there is no measured accuracy yet.

### 4.8 The Sentence tab: how a sentence is built

The Sentence tab shows each clause of the sentence on its own row. A main clause has five places: the first place, the verb that changes with the person, the middle, the verb end and what comes after it. A clause inside another has the word that opens it, the middle and its verbs. The code is `sentenceClauses` in `packages/core/src/nl/sentenceFrame.ts`. It works from the parse of the sentence (SyntaxDot on a server, else spaCy; section 2.7), so it is only as good as the parser.

When the parse shows signs of being wrong, the tab says "This structure may be wrong." under the rows (`structureDoubtful`). It looks for a phrase without a verb next to a main clause, and for a main word that is a participle or a noun while a conjugated verb sits somewhere else. On the 793 test sentences (2.7) it showed 9 times with spaCy, and all 9 were wrong, but it misses most of the wrong ones. With SyntaxDot it didn't show at all.

### 4.9 Book and Scroll: screens, spreads and time left

The code for Book is in `apps/web/src/screens/reader/BookPages.tsx`, `bookMath.ts` and `BookScrub.tsx`. Scroll is in `ScrollFlow.tsx`. Both use `flowAnchor.ts` to find words on the screen.

In Book, the whole text flows into CSS columns. On a phone a screen is one column as wide as the text area. On a wider screen it's two columns with a fold between them when **Two pages side by side** is on in Aa (the default), the text area is at least 700px wide, the window is 1100px wide or wider than tall and at least 560px tall, and each page gets a line of at least 22 em at the text size (`spreadFits`). A turn moves the text sideways by one screen width plus the gap (the turn width). Widths are whole pixels, so columns don't drift after many turns.

- **One flow.** The text shows as one flow, its pages (4.1, segments in the code) one after another, so the reader never sees where one ends. The "Page 2 of 11" in Book counts screens. Each page still has its own new words, blanks and help (4.4, 4.5), and the page you are in keeps its plan while you read it. When a page is recorded, the later pages are planned again with the new amount of help, except a page on which you have already opened or answered a blank or tapped a word. When you change a word, as with **I know it**, the text is planned again by the same rule, and on the pages that keep their plan only that word changes (`withUsedPlans`). A blank on a word you have just marked with **I know it** stays a blank there, as it does on the page you are in. The page the reader is in is the one holding the first word on the screen. When that moves into a later page, the ones before it are recorded as read with their own stats, so the staircase (4.6), the resume point and the reading speed work the same. Going back only moves the place. A jump from Contents only moves the place too: only the pages you see count, so the pages it skips are not recorded, and reading on from where it lands records as before. Turning past the last screen ends the text, and **Finish** records the pages not recorded yet. Neither makes the text read to the end (next item).
- **What counts as read.** A range of the text's characters counts as seen once it stayed on screen for 2 s without the reader moving on. Its time starts when the screen settles: in Book when the turn is done, in Scroll when the scrolling stops. It is written when the reader leaves it, or when the app is hidden or closed if its 2 s are up (`seenClock`). After a small scroll, the part still on screen keeps its time and only the newly shown part starts at 0. A range that could not be saved is tried once more, and if that fails too, its page does not count as read. A scrub, a jump or a fast scroll passes its screens in less, so they are not written. Each range is a `TextRangeSeen` event with its start and end offsets into the text (UTF-16 units) and the moment its 2 s were up. It syncs like any other event, so a screen of any size counts the same characters. In one visit only the characters not written yet are written, so Book writes about one range a page and Scroll about one a screen. A text is read to the end, for the Finished shelf and **Continue reading**, at the moment the ranges seen on all devices first cover 90% of its characters (`finishedAt` in `packages/core/src/reading/seen.ts`, the `text_seen` table, which also keeps the share seen). A jump to the end and **Finish** do not finish it. Pages are still recorded when the place passes them, so the resume point works as before. A page counts as read, for the page counts in Progress and the staircase (4.6), only when this visit saw at least half of it, counted from where the visit started reading. Otherwise it is written with `unseen` and only moves the place. A page passed unseen counts once the learner goes back and reads it, in the same visit or a later one: the `read_pages` table keeps the pages counted as read, and only those are not recorded again. The minutes left on Today, in the library and in Book's and Scroll's lines count the characters not seen yet, so a jump to the end and **Finish** leaves the whole text to read. Pages recorded by apps from before seen ranges carry no `rangesRecorded` flag and still finish a text when they reach its last page, so a text read to the end before stays finished. For a text read partly on such an app and read on with seen ranges, its old pages count as seen from the start of the text up to the end of its last old page (`withReadPrefix`), for the finish and the minutes left. **Mark as not read** clears the ranges too. Apps that do not know the event keep it and apply it once they are updated.
- **Help near the reader.** The English (Gloss, the Cloze meanings, Side by side) and the grammar marks show on the pages asked for in this visit, in Book and in Scroll. The page you are in is asked for first, then the three after it (a spread shows up to four), then the one behind. A page stays on that list when the reader moves on, so the text behind the reader keeps its English. The list starts again when the mode, the help settings or the plan change.
- **The help note.** The note that offers help with a text sits above the text, outside the flow. It is offered on the first page of a text opened at its start, only when that page has more new words than **New words to learn per 150 words** allows (`pageNeedsHelp`), and never on a story that comes with the app. It is hidden in Gloss, and it stays until the reader dismisses it.
- **Scroll.** Scroll shows the same flow in one scrolling column, and the text runs on without screen breaks. 120 ms after the scrolling stops, the app finds the first word on the screen. That word sets the page, the saved place and the line under the text (how far through: the share of the words before it, then the minutes left as in **What counts as read**). When it moves into a later page, the pages before it are recorded, as in **One flow**. Going back only moves the place. When the lines move (an answer comes in, the text size changes), that word stays where it was on the screen, also while the text scrolls. Only the **Finish** button ends the text.
- **What is on the screen.** Book and Scroll also report the first and the last word or open blank on the screen, again when the lines move. **Show answers** opens the blanks on the screen. Each one counts as revealed on its own page (4.5), and the ones opened before stay open. **Show grammar** counts the hits on the screen, and ‹ › go on to the other hits on the pages with help.
- **How many screens.** The x of the last word, or of a marker after it when that is further, says which screen the text ends on (`screenCount`). It's measured again when the text size, spacing, margins, the translations or the window change.
- **Which screen a word is on.** Its x before any turn, divided by the turn width (`screenAt`). A word broken by a hyphen is where it starts, in Scroll too (`wordStart`). After a re-measure the reader lands on the screen with the first word they were on, so changing the text size doesn't lose the place.
- **Saving the place.** The first word on the screen is saved as an offset in the text, with the page that holds it (`ReadingPlace` event, `reading_place` table, the newest per text wins). A jump from Contents saves the place the same way. It is dropped once its page, or a later one, is finished after it. A place saved while the pages before it are still being recorded is saved again after they are recorded. Another device opens on the same word (`wordAtChar`), Book on the screen that holds it and Scroll with the word at the top. If no word starts at the offset, because it falls on a quote or a dash, the text opens on the first word after it. Apps without Book skip the event.
- **Where you are.** A line under the text shows where you are. Book shows the screen ("2 of 11") and Scroll shows the share of the words before the first word on the screen ("11%"). Both then show the minutes left, as in **What counts as read**: the part of the text not seen yet, at the reader's speed.
- **Time left.** Reading speed in words a minute, starting at 100, a slow learner's pace. After each finished page: `wpm = 0.7·wpm + 0.3·sample`, where the sample is that page's words over its time. A page under 15 words or 5 s, or read faster than 450 or slower than 25 words a minute (skimmed, or put down), is left out. Minutes are rounded, at least one while anything is left (`minutesFor`).

### 4.10 Search in this text

The code is in `apps/web/src/screens/reader/annotations/search.ts` and `SearchBox.tsx`.

- **Folding.** The text and the query are compared folded: NFD, combining marks taken out, lower case, and _ĳ_ as _ij_. A map keeps each folded character's offset in the text, so a match gives offsets into the text as it is. The search is a plain substring search of the folded text, with no index. The folded text is kept while the reader is open, so a keystroke folds only the query, and it goes when the reader closes. A query under two characters finds nothing.
- **Results.** The search runs once the typing has stopped for 150 ms, and Enter searches at once and goes to the first result. Each result has about 40 characters of its paragraph on each side, cut at a word, and is listed under the heading it falls under. The list stops at 200, and the text marks every match.
- **The jump.** A result goes to the screen with the match's first word in Book, and puts that word 30% down the view in Scroll. "Page N" in Book is that screen.
- **Marks in the text.** The marks are boxes on the highlight layer (`HighlightLayer.tsx`), so a search draws no word of the text again. The layer also sets `data-found` on the matched words, which takes away a to-learn fill under the line. The strong mark goes with the next tap or any change to the query. Nothing is saved.
- **Cloze.** The words in open blanks are replaced with `_`, as many as the word has characters, before the search, so it neither finds them nor shows them in a snippet.

### 4.11 Export of highlights and notes

The code is in `apps/web/src/screens/reader/annotations/exportNotes.ts`, `highlightGroups.ts` and `ExportButton.tsx`.

- **Order.** The file and the Highlights tab use one grouping (`highlightGroups`): each highlight where the text has it now (`locateAnnotation`), in text order, under the heading it falls under. Highlights the text no longer holds go last, under "These words are no longer in the text." Bookmarks are left out.
- **The file.** `# <title>`, one line, then `##` for headings of level 1 and 2 and `###` for level 3. Each highlight is a quote with `> ` on each of its lines, and its note follows as a paragraph. A line of the note that has another after it ends in a backslash, a line break in Markdown, so the note keeps its lines, and an empty line still starts a new paragraph. Markdown marks inside a line of a quote or a note (`*`, `_`, `` ` ``, `[…](…)`) are kept as typed, so a viewer may show them as emphasis, code or a link. At the start of a line, a mark that would make a heading, quote, list item, rule, heading underline or fence gets a backslash, and an indent is kept with no-break spaces. Every `<` and `&` gets a backslash, so a viewer shows no HTML.
- **The name.** `<title> - notes.md`. In the title, each character a file name cannot hold (`\ / : * ? " < > |` and control characters) becomes "-", and the title is cut to 120 characters and 180 bytes in UTF-8, between characters.
- **Saving.** `saveFile` downloads the file. The desktop app moves downloads to the Downloads folder (`on_download` in `desktop.rs`). The Android app has no download handler yet, so it shows no Export. The toast comes only when the save call returned without an error. A browser gives no signal when a download is canceled or blocked, so the toast still says the file is saved then.

### 4.12 English from AI

**English from AI** in Settings → Reading has the AI provider translate the texts you add. The switch shows only when a provider is ready. Turning it on stores the time it was turned on (`translationSourceSince`, `liveSettings.ts`), and turning it off removes that time. The choice syncs, but only the device that adds a text sends it. The code is in `apps/web/src/services/liveExtras.ts`.

**Which texts.** When this device adds a text and the switch is on, it marks the text as added here (`markAdded`, called from `importWith` in `liveTexts.ts` before the analysis is stored). The mark stays on the device and never syncs (`vuurtoren.englishAdded`). A text is sent only when it has this mark, was added since the switch was last turned on, and has not been opened. Stories, news, course units and stories written by the AI are never sent, and neither are texts added on another device.

**The background pass.** The offline extras come first, as for every text. Then every sentence with words goes to the provider as a numbered list, 40 sentences per request (`translateSentences` in `packages/ai/src/tasks.ts`), and each answer is matched to its sentence by its number. The language server pairs the given English and reads each word's English off it by forced decoding (section 4.7). The extras store that English with source `ai` and `englishBy: "offline+ai"`, and sync carries them to the other devices. A device that already took the offline extras asks for the newer bundle every 15 minutes while the text is unopened there, its English is not from the AI and it was added less than a day ago (`takesNewerBundle`, `newerBundle` in `syncOnce`). A device whose own analysis of the text is newer keeps its own analysis and English. A sentence the provider leaves out keeps its offline English.

**Sent once.** The text is marked sent (`vuurtoren.englishSent`) just before the request, so a failure, an empty answer or an app closed during the request is final and is not paid for again. After a provider failure the provider is not asked again for 3 minutes. Without a language server nothing is sent, and the text is tried again later.

**Opening a text.** The first time the reader opens a text in a session, it waits up to 3 s for an AI pass that is running for it (`prepareOpen`). If the pass ends in time, the reader shows the AI English. Otherwise it shows the offline English, and the AI's answer is not stored. Opening a text added here marks it shown on this device, whatever the switch says, and a saved reading place or a seen range from any device counts as opened too. The text's word list does not. The English of an opened text does not change after that. Reading never calls a provider.

**Turning it off.** Each session, an unopened text added here that has AI English is made again with the offline English, and the AI English is not given to the language server. Opened texts and other devices' texts keep the English they have.

**An older language server.** A server that cannot pair a given English returns no words for it. The AI English is then stored with a hash of its sentence's Dutch (`nlHash`), and after a newer analysis it is kept only for a sentence with the same Dutch.

---

## 5. Practice

**In short.** You might recognize _huis_ in a story and still need practice writing it or remembering that it's _het huis_. Vuurtoren schedules those skills separately with FSRS, the same method it uses for its own flashcards. A small rating model (Elo, as used in chess) then picks an exercise you are likely to get right.

Practice trains the words you study (state `learning` or `known`) and the words you looked up while reading, in context, and **never writes to Anki**. Results go to Vuurtoren's own schedule, and every answer also counts as app evidence for the word (section 3.7).

Practice runs in short lessons (5.7). Sections 5.1 to 5.6 describe the parts a lesson uses.

### 5.1 One schedule per word and skill

Each (word, skill) pair has its own FSRS card. The skills are `recognition`, `recall`, `form`, `gender` and `listening`. Knowing _huis_ when you read it says little about typing it or knowing that it is _het huis_.

The scheduler is the `ts-fsrs` library with its default parameters and **fuzz off**, so schedules are reproducible (`packages/core/src/practice/schedule.ts`). A pair counts as "learned" once FSRS puts it in the Review state. The defaults come from Anki reviews. Once a skill has 400 answers, it is tuned on its own answers with the same optimizer and rules as the cards, and the new parameters are kept only when their log loss is lower (7.4). This is because spacing works differently for different things to learn. At delayed tests, spacing helped vocabulary by g = 1.15, and the effect for grammar (g = 0.11) was not significant<sup>27</sup>.

### 5.2 Grading an answer

Every answer becomes one of the four FSRS ratings, so an answer that needed help brings the exercise back sooner than a quick one. `packages/core/src/practice/grade.ts` does this:

| Attempt                                                         | Rating |
| --------------------------------------------------------------- | ------ |
| wrong                                                           | Again  |
| correct, but letter hints gave away at least half the letters   | Again  |
| correct with some hints                                         | Hard   |
| correct multiple choice or word ordering (guessing is possible) | Good   |
| correct typed answer                                            | Good   |
| correct typed answer, no hints, in under 4 s                    | Easy   |

A right multiple-choice answer can be a guess, so it is never Easy, and nothing discounts it further.

### 5.3 Checking answers

An answer is checked leniently, so small slips like capitals or a period don't make it wrong (`packages/core/src/practice/check.ts`):

- **Multiple choice**: exact match with the answer, after Unicode normalization and trimming.
- **Typed words**: case-insensitive, whitespace collapsed, curly quotes normalized, punctuation at the edges ignored (`loopt.` = `loopt`). Any accepted variant counts (e.g. both auxiliaries for verbs that take `hebben` and `zijn`). When you type the Dutch for an English word, another word with the same English also counts, and so does a noun without its article or with the wrong one. A note then gives the word or the article. In a blank, a word with the same English gets one more try. A **missing accent is still correct**, with a note ("Check the accent marks: één").
- **Word order and dictation**: as above, but all punctuation is ignored except apostrophes and hyphens inside words.

### 5.4 Exercise generators

Each kind of exercise has its own generator in `packages/core/src/practice/generate.ts`, except three. Lessons make the new-word card and the match-pairs round (`lesson.ts`, 5.7.7), and topic sessions make the topic cloze (`topicCloze.ts`). A generator returns an exercise, or nothing when the word lacks the data it needs, and then the session tries another kind.

| Exercise       | Skill       | Needs                                                                                                                                                                                      | How it is built                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| meaning-choice | recognition | a gloss, ≥ 2 distractors                                                                                                                                                                   | Dutch word (with article for nouns) → 3–4 English meanings                                                                                                                                                                                                                                                                                                                                      |
| word-choice    | recognition | a gloss, ≥ 2 distractors                                                                                                                                                                   | English meaning → 3–4 Dutch words; padded to 4 with vector neighbors (5.5)                                                                                                                                                                                                                                                                                                                      |
| cloze-choice   | recognition | a sentence, the answer's form in the word's data, ≥ 2 distractors in that form                                                                                                             | sentence with `____` → choose the word. The wrong options are words of the same part of speech in the same form (_bakt_ with _loopt_ and _gaat_), so the ending gives nothing away<sup>28</sup>. The options take the form the sentence's subject needs (_jij bakt_ with _jij loopt_). Forms are never made by rule (see below). Distractors are capitalized when the blank starts the sentence |
| cloze-typed    | recall      | a sentence                                                                                                                                                                                 | sentence with `____` and the English meaning as a hint → type the word as it appears in the sentence                                                                                                                                                                                                                                                                                            |
| gender         | gender      | a noun with one article                                                                                                                                                                    | "de or het?", then a rule when one applies (`-je` → het; `-ment`/`-isme` → het; `-heid/-teit/-ing/-ie` → de)                                                                                                                                                                                                                                                                                    |
| separable      | form        | a separable verb and a sentence where the particle stands apart                                                                                                                            | the real sentence among wrong builds: unsplit (_Ik opbel hem_), particle before the verb, particle right after the verb                                                                                                                                                                                                                                                                         |
| perfect        | form        | participle and auxiliary                                                                                                                                                                   | `Ik ____ (lezen), perfect tense` → `heb gelezen`, with subject `ik`, `hij` or `wij`                                                                                                                                                                                                                                                                                                             |
| verb-form      | form        | past or present forms                                                                                                                                                                      | "Put the verb in the past tense: lopen", then `wij ____` → `liepen`                                                                                                                                                                                                                                                                                                                             |
| adjective-e    | form        | an adjective whose inflected form differs                                                                                                                                                  | one of four templates: `een ____ huis` (no -e), `het ____ huis`, `een ____ man`, `de ____ man` (-e)                                                                                                                                                                                                                                                                                             |
| scramble       | form        | a sentence of 4–9 words                                                                                                                                                                    | shuffled words (first word lowercased so it does not give itself away) → put them in order                                                                                                                                                                                                                                                                                                      |
| dictation      | listening   | none                                                                                                                                                                                       | text-to-speech of a sentence of ≤ 8 words containing the word, else the word itself → type what you hear                                                                                                                                                                                                                                                                                        |
| listen-build   | listening   | what scramble needs, and the sentence's English                                                                                                                                            | hear the sentence → build it from the scramble tiles                                                                                                                                                                                                                                                                                                                                            |
| say            | recall      | a sentence of ≤ 8 words with its English                                                                                                                                                   | the sentence with a speaker → say it out loud (5.7.6)                                                                                                                                                                                                                                                                                                                                           |
| write          | recall      | a gloss                                                                                                                                                                                    | English meaning → type the Dutch word, a noun with its article. What counts before a noun is the table in `packages/core/src/practice/articles.ts`: a noun counts alone and with any article, and the note says "Also right" only of an article that is right. A word that is no noun counts alone                                                                                              |
| use            | recall      | a gloss                                                                                                                                                                                    | the word and its meaning, with the start of a sentence when there is one → make your own sentence, checked by the AI provider (only with an AI provider)                                                                                                                                                                                                                                        |
| topic-cloze    | recognition | a sentence from a topic hit with its own English (not from the offline translator or the AI), a family word marked in it that occurs once in the sentence as a whole word, ≥ 2 distractors | sentence with `____` and its English → choose the word. The 2 or 3 wrong options come from the topic page's word family: words that fit the same slot but sit in other meaning groups (_dinsdag_ with _vrijdag_ and _zondag_). A word with two senses sits in both its groups, so neither sense is offered against it. Only in topic sessions, never in lessons                                 |

The word families of the topic cloze are closed lists in `TOPIC_CLOZE_FAMILIES` (`topicCloze.ts`), and every word in them is on its topic page. Five topics practice with it: numbers, dates-and-time, prepositions, indefinite-pronouns and adverbs. Each passed a blind check by two judges of 20 items (adverbs 19 of 20, the others 20). Modal-particles had one right answer in 14 of 20, so it keeps cloze-choice. A topic cloze needs English that came with the sentence: Tatoeba sentences, and the sentences of a bundled story or news item with their own English. A sentence from your own texts has only the offline translator's English, and an AI practice sentence has the AI's English, so neither gives a topic cloze. The exercise is filed under the blanked word, so _om drie uur_ counts for _drie_.

Word forms and the perfect-tense auxiliary come from Wiktionary (`server/nlp/src/vuurtoren_nlp/wordforms.py`). Where it has no form for a slot, the form is one seen in your analyzed texts or the bundled stories (`observedForms` and `withObserved` in `packages/core/src/practice/forms.ts`). A slot seen with two different forms is left out, and no form is ever made by rule. Wiktionary records the auxiliary for only about 3 % of verbs. For the rest, Vuurtoren uses how often the participle appears with `hebben` vs `zijn` in the Tatoeba corpus, then a curated list of `zijn` verbs, and defaults to `hebben`.

### 5.5 Choosing distractors

The wrong options in a choice exercise should be real words to you, close enough to make you think, with only one right answer<sup>28,29</sup>. They come from two places.

**Local pool** (`packages/core/src/practice/distractors.ts`). Wrong options come from the other words in the session:

- They must have the **same part of speech**, and must not be the word itself. At A1 a meaning question takes words of other sorts when too few of its own are left.
- **No synonyms.** A candidate is dropped if any of its glosses equals, contains or is contained in one of the answer's glosses, compared as whole words after removing parentheses, articles and "to" (`house` vs `house, home`). Otherwise there would be two right answers.
- They must have **similar frequency**: Zipf within ±1, widened step by step up to ±8 until there are enough.
- **Words you know come first**, so that the options are real words to you.

**Vector neighbors** (`server/nlp/src/vuurtoren_nlp/similar.py`, `POST /similar`). When a word-choice exercise has fewer than 4 options, it is padded with related words from spaCy's word vectors:

| Rule                | Value                                                                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary          | the 30,000 most frequent single-word dictionary headwords (nouns, verbs, adjectives, adverbs), Zipf ≥ 2.5                                                                                                       |
| Same part of speech | required                                                                                                                                                                                                        |
| Cosine similarity   | 0.3–0.7: related but not a near-synonym (wider pass: 0.2–0.8); a band we chose                                                                                                                                  |
| Frequency           | Zipf within ±1.0 (wider pass: ±1.5)                                                                                                                                                                             |
| Excluded            | words containing the query or contained in it (`huis` / `huisarts`); words sharing an English gloss with the query, after mapping a few English synonym groups (`house/home/dwelling`, `happy/glad/content`, …) |

The app checks the synonym rule again with its own dictionary before using a neighbor, and only uses neighbors whose meanings are known.

### 5.6 Example sentences

Most exercises need a sentence with the word in it, so Vuurtoren looks for good example sentences.

**Where they come from**, best first (`packages/core/src/practice/sentences.ts`, `apps/web/src/services/livePractice.ts`):

1. **Your Anki card's example sentence**, if the word can be found in it: as the lemma, a form from Wiktionary, or a regular ending (`-s/-en/-je/-tje` for nouns, `-e` for adjectives, `-t/-te/-ten/-de/-den/-end` and `ge…d/t` for verbs). There is no prefix guessing: _Zij_ is not _zijn_, and _manier_ is not _man_.
2. **Your own texts**: up to 3 sentences of 4–16 words, from your 15 most recent analyzed texts.
3. **Sentences the AI provider wrote** for the word in an earlier lesson.
4. **Tatoeba** (CC BY 2.0 FR) through `POST /sentences`, for words that have fewer than 2 sentences so far: up to 2 sentences of at most 14 words.

**Ranking.** Outside lessons, a sentence of 5–15 words always beats one outside that range (scramble uses 4–9, dictation 3–8). Ties go to Anki, then your texts, then the AI's sentences and Tatoeba. A lesson puts sentences with fewer unknown words first (5.7.4). A cloze skips sentences where the word appears twice.

**How "easy" Tatoeba sentences are chosen** (`server/nlp/src/vuurtoren_nlp/sentences.py`). Each stored sentence (3–25 words, ≤ 160 characters, no URLs or markup) gets a difficulty score: 0.5 per word, +2.0 per rare word (Zipf < 3), and +2.0 if it has fewer than 4 words. The lowest scores come first.

**Limits.** This approximates "i+1" (a sentence where only the target word is new) with general word frequency. It does not use your own learner model. A Tatoeba sentence can still contain a common word that you have not learned.

<a id="47-lessons"></a>

### 5.7 Lessons

If you've seen _opbellen_ while reading, Practice can ask you to use it in a different sentence. It uses your past answers to estimate whether you can build the sentence or are ready to type it. The picker aims for an exercise you're likely to get right, with a target probability of 0.85<sup>22,23,30</sup>.

The words you learn come in short lessons of about 10 words, which take 4 to 6 minutes. **Today** has the day's flashcards and then a lesson of sentences and grammar (5.7.9), and on **Practice** you choose a lesson yourself. The code is in `packages/core/src/practice/` (`select.ts`, `elo.ts`, `choose.ts`, `lesson.ts`, `known.ts`) and in `apps/web/src/services/livePractice.ts` with `lessonSignals.ts`; the day is in `packages/core/src/today/` and the `today*.ts` files beside `livePractice.ts`. If you pick fewer skills under **Practice options**, the older session builder in 5.8 is used instead. The studies behind each choice are listed in 5.9.

The Practice button on a grammar topic page starts a session of that topic's exercises (`buildTopicSession` in `topic.ts`). Its sentences are the topic's hits in your texts, up to 400 Tatoeba sentences (2.8) and earlier AI sentences of the topic. The topics on _de_ and _het_, the perfect tense and _hebben_ or _zijn_ also ask common nouns and verbs that need no sentence. Sentences this device showed in a session of the topic in the last 60 days are left out. When too few others are left for 5 exercises, they are used again. With an AI provider, a topic with a scramble, fewer than 6 sentences and no AI sentences yet asks it for more. Sentences with at most one word you don't know yet (5.7.4) come first, in a random order, then the rest by fewest unknown words. A session has up to 10 exercises. The word kinds and the topic cloze give at most 2 exercises on one word, and a scramble is used once per sentence. On a page that also has a word kind, a scramble counts toward its word's 2. With fewer than 5 exercises there is no session, and the page says why with the lines below. When the AI provider was asked and wrote no sentence it could use, it says "This topic needs more sentences before you can practice it. Your AI provider could not write them. Read a text that uses this topic, or try again later."

Practice shows only when the session would have 5 exercises, or when it would ask the AI provider for sentences (`topicPracticeReady` in `livePractice.ts`). The check builds the same session from 10 Tatoeba sentences, which is enough to decide 5, and never asks the AI. Its answer is kept for 10 minutes and is checked again after the reader loads a text's grammar, after the AI settings are saved, and after a topic session asked the AI (`topicReady.ts`). The grammar point on Practice (5.7.7) and the Practice links on a course unit's Grammar tab follow the same rule. Practice grammar on the Grammar screen opens the first ready topic, and the next topic on the learning path is the first ready one you have not practiced. When a topic is not ready, its Practice place on the topic page says why: "This topic needs more sentences before you can practice it. Read a text that uses it, or choose an AI provider in Settings → AI settings." when an AI provider, once set, would fill the session (the check answers `"needs-ai"`: a sentence kind other than the topic cloze, fewer than 6 sentences and no AI sentences of the topic yet), "This topic needs more sentences before you can practice it. Read a text that uses it, then come back here." otherwise, and "Practice needs the server that prepares texts, and Vuurtoren can't reach it right now. Try again later." when the check could not reach the language server (`PracticeNotReady` in `GrammarCommon.tsx`).

An answer there counts for the topic only. It is stored with its grammar page and goes into the Elo replay like every answer, so it moves θ and d (5.7.3). It makes no practice item, answers no card and changes no word's schedule or step. The word does not count as practiced, so it still gets the new word card and the sentence from your reading first (5.7.4, 5.7.7). A miss there comes back once at the end with another exercise of the topic, an easier one where the topic has one, or with the same sentence when there is no other (`topicComeBack` in `topic.ts`). The second answer does not count for the topic. A miss is not one of the words you got wrong this week and does not count for a grammar point. These answers are also left out when the practice skills are tuned (7.4). An older app that has not updated yet still includes synced topic answers when it tunes, and its parameters sync to every device. The latest tune of a skill wins, so the next tune on an updated app replaces them with parameters trained on word answers only, unless the old ones fit those answers better. A topic score that uses them is planned.

#### 5.7.1 What the app knows about each word

| What                                                                             | Where it comes from                    |
| -------------------------------------------------------------------------------- | -------------------------------------- |
| Card state, FSRS stability, last review, recall now (`pKnown`)                   | the learner model (3.4–3.7)            |
| Lookups of the word, when, and in which text                                     | `WordLookedUp` events, `word_lookups`  |
| Reader blanks right or wrong, with or without a hint                             | `ClozeAnswered`, `word_evidence`       |
| Every practice answer: word, kind, right or wrong, grammar page (topic sessions) | `ExerciseAnswered`, `practice_answers` |
| Frequency (Zipf), part of speech, gender, forms                                  | dictionary and language server         |
| Ignored words                                                                    | word states                            |
| Your reading level                                                               | the staircase (4.6)                    |

#### 5.7.2 Which words go into a lesson

This is the pick for a Practice lesson whose words are not named. The day's words are chosen as 5.7.9 says.

Practice items that are due (FSRS, 5.1) come first. The rest of the places go to the words with the highest **need × use**.

Every word you practiced keeps its schedule, also a word you only tapped while reading, and only an ignored word drops out. Its items are due on the day FSRS sets, and never come back on the day you answered them. The number of due exercises on Practice comes from the lesson itself, so a due item without an exercise is not counted. That lesson is made in the background when the number is counted, and Start gives the same one (`dueLesson` in `livePractice.ts`). It takes the oldest due words first and goes on to the next ones until it is full or every due word was tried. The first look waits at most 15 seconds for the language server, and all looks after it at most 5 seconds together. The number for tomorrow is counted the same way. While the day's list is being counted this count waits, so two never run at the same time. The badge in the menu comes from the day's list. A word you never practiced has no items, so on a new learner's first day nothing is due (`keepsSchedule` in `livePractice.ts`).

With the app's own cards, a word whose card has started has that card as its one schedule. We leave its practice items out of today's and tomorrow's numbers and the due exercises, and a lesson where no words are named does not ask it, although it can still give the wrong choices for another word. A lesson from a list (this text, mistakes) asks it, and the other words give its wrong choices. When fewer than two of those in the lesson are of its part of speech, we look for more among all your words (`moreChoices` in `livePractice.ts`). For all the words that only give wrong choices we read the dictionary pack on your device and look up no meanings on the language server, so a word the pack lacks, such as a compound, is not picked. Without a pack we ask the server, and keep each answer until you close the app. These words add at most 5 seconds to the wait for a lesson (`CHOICES_MS`). After that the lesson starts with the wrong choices found so far. A word from a list with no exercise within its reach gets the lowest step above it. Progress still counts its items under Learned in practice and By skill. A word whose card has not started is counted like any other (`cardWords` in `livePractice.ts`).

- **Need** is highest when you recall the word only partly (0.3 to 0.9). The upper end, 0.9, comes from one study, where practice aimed at 86% and 94% recall kept memory best<sup>30</sup>, although a right answer that comes easily teaches less per trial<sup>31</sup>. The lower end, 0.3, is chosen, not fitted. Need goes up when you looked the word up twice or more, when you looked it up in the last 3 days, and when you got it wrong in the last 7 days. Spacing the answers out helps, and the total gap matters more than whether the gaps grow<sup>27,32,33,34</sup>.
- **Use** is higher for more common words.
- **Left out:** ignored words and words you reviewed on their own card today (the app's cards, or Anki as of the last sync). A word with recall 0.95 or more whose last three practice answers were all right keeps a tenth of its score, so it comes up only now and then as a check.

Three signals are planned but not in the lesson yet. A word whose card slipped would get more need, and words on the page you just read and the next pages would get more use, because learning words before a text helps you understand it<sup>35</sup>. Words you dismissed from suggestions would be left out.

When you start a lesson from a list (this text, mistakes), only those words are in the pool.

#### 5.7.3 Which exercise: a small Elo model

FSRS decides when a word comes back, and Elo picks how hard the exercise is. Each answer counts as a match between how well you hold a word (θ) and how hard a kind of exercise is for you (d), like the Elo rating in chess. Learning apps use it this way<sup>36</sup>. Bigger models predict only a little better<sup>37,38,39</sup>, and simple models hold up best when there are few answers<sup>40</sup>, so we chose Elo.

The exercises sit on six steps: 1 pick it (meaning-choice, word-choice), 2 in a sentence (cloze-choice, topic-cloze, gender, adjective-e, separable), 3 build it (scramble, say), 4 hear it and build it, 5 type it (cloze-typed, perfect, verb-form, dictation, write) and 6 use it in your own sentence (only with an AI provider). The app shows them as four stages: Understand, Build, Write and Use (`STEP_OF` in `choose.ts`). Easy formats come first and recall later, as studies of flashcard learning advise<sup>41,42</sup>.

"Hear it, build it" plays a short sentence once by itself (the play button plays it again, the snail button plays it slowly), and you build it from tiles. Recordings from the audio pack play when there is one, else the system's Dutch voice.

- **θ at the start** is `logit(pKnown)` (with pKnown kept between 0.05 and 0.95). It goes down 0.3 per lookup, up to three, when you looked the word up in the last 14 days, and moves 0.3 for each reader blank you got right more than wrong (up) or wrong more than right (down), at most three either way. θ and d stay between −4 and 4.
- **Forgetting.** Before a lesson, the θ a word has from its answers goes down by what FSRS says you forgot since the last answer: `logit(R now) − logit(R then)`, with R from that answer's skill (5.1), kept between 0.05 and 0.95. An exercise gets harder for a word as time passes<sup>36,42</sup>. There is no shift on the study day of the answer, so a word answered today gets the same exercise as before. One right answer and 30 days away lower θ by about 2.2 (`forgetting` in `elo.ts`, `lessonSignals.ts`).
- **d at the start** goes from easy to hard: meaning-choice −2.0, word-choice −1.6, topic-cloze −1.4 (only in topic sessions), cloze-choice −1.2, gender −1.0, adjective-e −0.8, separable −0.6, scramble −0.4, say −0.2, listen-build 0.1, perfect 0.4, cloze-typed 0.6, dictation 0.7, verb-form 0.8, write 0.9 (the English, type the Dutch) and use 1.2 (your own sentence, checked by the AI provider; only with an AI provider). These change with your answers.
- **The chance you get it right** is `p = g + (1 − g) · σ(θ − d)`. Here `g` is 1 divided by the number of choices for multiple choice, because a guess can be right, and 0 otherwise. This is the lowest a guess can be, because when a wrong option is easy to rule out, guessing succeeds more often<sup>43</sup>.
- **The pick** is the kind your word can do whose `p` is closest to 0.85<sup>22,23,30</sup>. A beginner, with fewer than 800 known words, gets no perfect-tense or past-tense exercises yet (`BEGINNER_KNOWN` in `livePractice.ts`, `beginner` in `lesson.ts`).
- **At most one step up:** never more than one step above the hardest step you got right for this word outside a topic session, so you type only after you have built the sentence. A word with a card starts at step 2 and gets step 1 only when it has no other exercise, and a word you marked known starts at step 3 (`maxStep` in `choose.ts`). A hard exercise helps most when you can still get it right<sup>31,44</sup>.
- **In the day's lesson** (`sentenceLesson` in `livePractice.ts`) each word is asked in a sentence, at the stage after the one it passed (`openRung`), and never below Build. Only exercises that use a sentence of the word and ask for more than its meaning are made (`inSentence` in `lesson.ts`). When the word has none at its stage, it gets the next stage down, else the lowest step above. A kind the word had on its last day is left out when another one fits, and Use is not asked.
- **After an answer** θ and d move toward what happened: `θ += K(n)(r − p)` and `d −= ½ K(n)(r − p)`, where `r` is 1 or 0 and `K(n) = 0.8 / (1 + 0.1 n)` gets smaller as a word or kind collects answers. A peek or a hint counts as half (`r` = 0.5), like a hinted blank.
- **Nothing extra is stored.** θ and d are worked out again from `practice_answers` in time order, so every device gets the same numbers.

Misses in lessons are also counted per grammar point (gender, the -e ending, the perfect, separable verbs, verb forms, word order). A grammar point you missed twice or more in the last 7 days wins close calls in the next lessons (`weakPoints` in `lesson.ts`).

#### 5.7.4 Which sentence

Sentences come from the places in 5.6. Before an exercise uses a sentence, the sentence has to pass these rules:

| Exercise         | Length                             | The other words                                                                    |
| ---------------- | ---------------------------------- | ---------------------------------------------------------------------------------- |
| build, hear, say | up to 7 words, at least 4 to build | all known to you (recall 0.8 or more) or very common small words                   |
| blank            | up to 12 words                     | at most one you don't know, and only if that stays within your reading level (4.6) |

The aim is about 98% known words<sup>19</sup>.

- A sentence always comes with its English, so you can follow it before you can read all of it. Sentences from your texts are translated offline (2.5), and one without English isn't used for building or hearing.
- The first time you practice a word, the sentence from your own reading comes first. After a right answer without help it's a different sentence, because meeting a word in different sentences helps<sup>45</sup>. After a miss the same sentence comes first.
- When the exercise used another sentence than the one you met the word in, that one shows after the answer as "Where you met it".
- With **Use AI for extra practice sentences** on (Practice options), Practice asks the AI provider in the background for sentences made of your known words, for up to 8 words a lesson that have fewer than 3 good ones. The language server checks them, and the next lesson can use them. A word without a sentence that passes gets only exercises that need none.
- Building has one tile too many: the other article, or another form of a word in the sentence.
- Tap a tile to hear it, hold it to see what it means, or press Hint for the next tile.

#### 5.7.5 Words you know, and your cards

- **I know it** gives the card a mature schedule, so the word counts as known. The card is due in 21 to 35 days, or on its own date when that is later, and its memory is not weakened (`neverSooner`). The same rule is applied again when the event is replayed, to the card with the answers from your other devices. It comes up rarely. Today asks its check as a flashcard, and lessons may start at building. **Again** on that flashcard sets the word back to Learning (`missedCheck`). The card you answered takes its step of 10 minutes (7.3), and the word's other cards come back the next study day, unless one is due sooner. One Good then sends such a card a few days away, like any forgotten word. Its last answer stays the moment of the mark, so its stability is set below the one that Again leaves, to the value with which Good on the next day gives the same memory as Good after Again (`missedMemory`).
- **A word with a card gets "pick the meaning" only when it has no other exercise**, because that's the card's job. Practice trains the word in sentences, saying it, its forms and its sound instead. Writing a new word in a sentence taught more than reading it in three sentences, when each task took as long as it needed<sup>46</sup>.
- **With the app's own cards**, a due card is asked as a flashcard. Only Review and the reader's blanks grade a card (7.5.1), and exercises grade none.

#### 5.7.6 Saying a sentence

"Say this sentence" shows a short sentence with its English and a speaker, so you can hear it first. You tap the mic (or press M), say it, and tap again.

- **On a computer** it is off for now. When it is on, the language server listens with Whisper base<sup>47</sup>, offline (`listen.py`).
- **On a phone** Android's own Dutch speech recognition listens, so no server hears anything.

It's at the same step as building, because both make you produce the sentence. Whisper base gets about 3 in 10 Dutch words wrong even for native read speech<sup>47</sup>, so the check allows some mistakes: the sentence's words are lined up with what was heard, a word of four letters or more may be one letter off, and 70% of the words is enough. Below that, the feedback shows what was heard with the missing words underlined, and "I said it right" counts it as right. The right answer takes the place of the miss, at its time (`corrects`). Silence counts as nothing heard, because Whisper can make up words from silence<sup>48</sup>. "I can't talk now" (S) skips speaking for the rest of the lesson. The exercise only comes up when something can listen.

#### 5.7.7 Where a lesson starts

Today opens the flashcards of the day and then its lesson (5.7.9). Practice has the lessons you choose (`PracticeGroups.tsx`), and `slips` in `todaySlips.ts` finds the words of the first two:

- **Words you know**, up to 10 words you remembered, the ones answered longest ago first (`knownKeys`). The word's card was answered Hard or better on two study days and is not being learned again now. An answer that came in with a card and has no date of its own counts as a day. With your words in Anki they are the words in the Known state. Words of the day's list and words whose check waits are left out. The lesson (`startKnownWords`) names no card, so no date changes, and a right answer counts for the skill;
- **Your mistakes this week**, the words you missed since Monday and have not answered right since;
- up to three grammar topics that are not mastered yet, each of which opens that topic's practice;
- one kind of exercise, or **Match the pairs** (`lessonOfKinds`, 5.7.8).

Two more are tiles of Words (`WordTiles.tsx`), beside **Review**: **Learn new words**, the next 10 new words after the day's list as flashcards (`moreNewCards` in `todayCards.ts`), and **Words you met while reading**, the words you looked up in one text and never practiced (`met`).

A text in which you looked up a word ends with those words and "Practice these N words". Without lookups it offers the text's new words from your level.

A word without a card that you never practiced is shown first as a "new word" card, with its sound, meaning and sentence. When three or more words of the lesson start at the first step, a short match-pairs round comes before the exercises. Neither is graded.

With words in Vuurtoren, the "new word" card also has **I know it**. It marks the word known, as its word card does, and the card stays with Undo and **Continue**. Continue takes the word's exercises out of the lesson.

#### 5.7.8 The lesson

A lesson has 10 words (`LESSON_SIZE`), or 5, 15 or 20 when you change **Lesson size** in Settings → Cards and new words (`LESSON_SIZES` in `lesson.ts`), each once. A second recall in the same lesson adds little for the time it takes<sup>31,42</sup>, and recalling it again on a later day adds much more<sup>49</sup>. The day's lesson (`partSlots` in `progress.ts`) has up to that many sentences, one word each, and then the next grammar lesson of the day. A miss shows the right answer<sup>50</sup>. For gender, the -e ending, the perfect, separable verbs and word order, it also gives one line on the rule and a link to the grammar page, and for verb forms the link alone, because correcting mistakes and teaching grammar rules both help<sup>3,51,52,53</sup>. The word then comes back once at the end, one step easier and in another kind, and that kind is never speaking or listening. A word that has no other kind gets the same exercise again (`comeBack` in `lesson.ts`).

**A lesson of chosen kinds.** When you choose one kind on Practice, such as **Put the words in order**, `lessonOfKinds` in `livePractice.ts` makes the lesson. It takes only words you have started (`startedWords` in `startedWords.ts`): the due ones first by date, then the ones answered longest ago. Ignored words, words whose cards are all suspended, words that only have the mark **I know it** and words whose check waits (`checkWaits`) are left out. The steps of 5.7.3 are not followed, and the exercises name no card and no item of the day's list. A word that has no such exercise gives its place to the next one, until the lesson is full or every started word was tried. Words with a sentence that fits you come first, and words with only hard sentences fill the places that are left. The server is asked for at most 5 s in all (`CHOICES_MS`), and after that the lesson is made from what is on the device. When it is empty because the server was away, it throws `ServerUnreachableError`. Kinds this device can't ask now are left out first (`kindsHere`): hearing without a Dutch voice, saying without speech recognition, and your own sentence without an AI provider. **Match the pairs** grades nothing. It has `pairCardsIn(size)` cards of five pairs, one for every five words of the lesson size and at least one, and here a word whose check waits may take part.

#### 5.7.9 The day

With your words in Vuurtoren (`wordsHere`), `buildDayPlan` in `plan.ts` makes one list for each study day, which starts at 4:00 local time. The list has three kinds of step: the flashcards (due cards, new words and checks), places for sentences, and grammar. Today's **Continue** opens the flashcards first and then the lesson with the sentences and grammar.

A flashcard is for remembering a word and a sentence is for using it. A word gets a sentence only after it was remembered on two different days, and only the flashcard and the reader's blanks set its date.

**Two speeds.** Exercises and flashcards are timed apart. The exercise pace (`paceOf` in `minutes.ts`) comes from the last 14 study days before today with lesson answers (`PACE_DAYS`): each day's answer times added up, one answer as at most 60 s, divided by its items. It is the median, rounded, between 15 and 60 s, and 30 s with fewer than 3 such days (`PACE_FROM_DAYS`, `PACE_DEFAULT`). The flashcard pace (`cardPaceOf`) comes from the last 14 study days before today with answers in Review: the time of all answers, each at most 60 s, divided by the number of different cards. It is the median, rounded, between 3 and 60 s, and counts from the first such day. Until then it is 9 s (`CARD_PACE_START`), and 36 s on the first day (`FIRST_DAY_CARD_PACE`), when every card is new and takes about three looks. Today shows the minutes of a part from the pace of its kind. The minutes of a finished day are the measured ones: `measuredMinutes` adds up the answer times of the day's exercises and Review, each as at most 60 s, and rounds the sum.

**The size of the day.** `daySize` is the minutes of **Minutes a day, at most** × 60 / exercise pace, at least 5 exercises.

- **Grammar** takes a quarter of `daySize`, a tenth at 5 minutes, and a twelfth when every topic is Mastered (`grammarShare`). It is cut into lessons of 5 to 8 exercises, one topic each (`grammarSets`). What is left under 5 is carried to the next day. A topic without enough sentences gives its place to another one when the lesson is made. The device keeps the made lessons for the day (`todayGrammar.ts`), and after the first answer of the day the topics stay, also after a reload.
- **The words' time** is the minutes without the grammar, at least 60 s. A sentence counts as the exercise pace, at least 15 s. Sentences get a fifth of this time and flashcards the rest (`sentencesFor`, `daySplit`).
- **When few words can have a sentence**, the flashcards get the free time. The words that can are counted as 0.9 of the due words that were remembered on a day before, plus the words that are ready and not due (`cardWords` in `plan.ts`). When the flashcards leave time free, it goes to more sentences.
- **With nothing due** there are at most three quarters of `daySize` flashcards, so that a free day does not bring a hundred new words. A day has room for at least 3.

**The flashcards.**

- **Checks** of words marked **I know it** since the start day and not answered since: at most 10, and at most a quarter of the flashcards (`KNOWN_CHECKS_PER_DAY`). Three come at the start of the day and the others last.
- **Due words and cards** come earliest first, and a due word that was looked up in a lesson comes before them.
- **New words** are at least 3 while there are any, and a tenth of the flashcards when that is more, up to half as many as the minutes (`newWordRange`). More come only when nothing is due. A word looked up in a lesson that has no answer on a card since comes first, whatever list it is from. Then come saved words that are on the common-word list of your stop (`levelKeys` in `todayInput.ts`), the newest first, which can take all the places. Of the places left, 3 in 10 are for common words of your stop or a lower level, and those saved words count for them. The rest are for the other words you saved, the newest first (`newWordPlaces`). A place one side cannot fill goes to the other.
- On the **first day** there are only 10 new words, and no sentences or grammar: saved words of your stop first, then those of your first story.

A word of the list without a card gets its card with its first answer in Review (7.6). What is due and does not fit waits. After 3 or more study days without activity (`AWAY_DAYS`) the first flashcards, as many as a lesson size, are the words you most likely still know. With your words in Anki no list is made. A list made by 0.5.2 has no flashcard pace. When nothing of it was answered it is made again, and otherwise it stays: its words are asked as flashcards, and it has no sentences.

**The words of the sentences.** The list holds only places (`s:0`, `s:1`), and `sentenceWords` in `todaySentences.ts` chooses their words when the lesson opens, because only then is it known what was forgotten. A word is **ready** after it was remembered on two study days (`remembered`, `readyWords`). A day counts for a word when the first answer of the day on its flashcard was Hard, Good or Easy, or a right blank without a hint in the reader, and no answer of that day was **Again**. So the learning steps of one day are one day at most. A word answered **Again** today gets no sentence today, and **Learn it again** starts the count anew. A ready word can have a sentence when it has a card that is not on hold, it is not due and no check of it waits. A word remembered today must have had no exercise today. Any other word must have had none in the last 2 days, its last one right, and it must not have passed Write (`spareWords` in `todayInput.ts`). The goal words come first: the words that the route asks a step further, which may come also after a wrong last answer. Then come the words remembered today, then the others. Within each, a word with one right day at its next step comes first, then the earliest due. A place that no word can fill leaves the day's count.

**Parts of the day.** `partSlots` in `progress.ts` cuts the list into one run of flashcards and then lessons: up to **Lesson size** sentences and one grammar topic, as often as the list has them. With **Mix flashcards and exercises** (Settings → Cards and new words, off at first) there are rounds: the flashcards in runs of about 20 (`ROUND_CARDS`), each followed by some of the sentences and grammar. A round of flashcards is done when the learning steps of its cards are. The setting changes only the cut, never the list. An item stands once in the list, so an answer is counted once.

**More words after the list.** Once the list is done, Today offers one thing at a time (`useMoreToday.ts`), and Review shows it as flashcards:

1. Words that are due and did not fit in the minutes, 10 at a time, the earliest due first (`moreDue` and `moreDueCards` in `todayMore.ts`, `dueWordsLeft` in `todayInput.ts`). Each word is there once, and words answered today are left out. A word this device can't ask gives its place to the next.
2. The next 10 new words (`moreNewCards`), the words looked up in a lesson first and then in the order of `newWordOrder`, once a day: not when a new word outside the list got its card today already (`usedToday`). **Learn new words** in Words has no such limit.
3. The line about tomorrow.

The end of a review and a Review page without a card offer the first of 1 and 2 that applies, beside the way back (`ReviewEnd.tsx`). With neither, it offers the words you are learning, except after extra new words. The list itself does not change.

**Tomorrow's count.** `tomorrowDue` in `todayTomorrow.ts` runs the planner for the next study day with what is known now, and stores nothing. It counts the words among its flashcards that come back. New words and checks of words marked **I know it** are not counted, a word with two skills due counts once, and a word without a card and without English is left out. Topics whose sentences are not counted yet can take places from the words tomorrow, so the plan is also made with those topics full, and the lower number is shown. With 0 there is no line. The line (`tomorrowLine` in `todayText.ts`) promises no new story, because the story of the day arrives on its own day.

**The order on Today.** The day's card comes first and the text to continue after it. They change places when, from 14 days after the start day on, no day in the last 14 had as many flashcards and exercises as a lesson, or as its list needed, and you read on at least 3 of them, and always with your words in Anki (`todayFirst` in `todayFacts.ts`).

**Story and news.** Today shows the newest day's story and all its news, the news with the highest share of known words first (`todayShelf.ts`). At A1 it shows only the story, from 90% known words, and at B2 nothing.

**Optional.** Under the rest, Today shows the slips of 5.7.7. On Today a slip of words needs 5 words, and **Words you met while reading** takes the text with the most of them. A word leaves **Your mistakes this week** with a later right answer or **I know it**.

**A day back.** From 3, 7 and 14 days away the lighthouse on Today has 2, 3 and 4 layers of weather (`weatherLayers` in `away.ts`). About every 20 flashcards of the day's list take one away, or all of them when the list has fewer. Each lesson you finish and each text you finish for the first time takes one away too.

**The weekly postcard** has the days that counted in the week, the words practiced, the texts finished and a sentence you read (`todayPostcard.ts`). A week with no counted day has none.

**Days in a row.** A study day counts (`dayCounts` in `streak.ts`) with one of these:

- as many graded answers and reviews as one lesson has. The size is the smaller of the one the day's list was made with and the setting (`lessonSizeOn`), so a larger setting takes no day away;
- a finished list, with at least one answer that day. The places for sentences are not needed for that (`neededItems`), so that every device agrees;
- a text finished for the first time, which is when 90% of it was seen (`FINISH_SHARE`);
- 500 words read (`READ_WORDS_DAY`). Words count on the day they were first on screen for 2 s.

The start day is the study day on which this version first opened, stored once per language as `start:<lang>` (`ensureStartDay` in `packages/db/src/today.ts`). Before it a day counts with any answer, review or reading (`daysSince` in `todayDays.ts`). From the start day on, a day that counts is written down as `done:<lang>:<day>` (`noteDone` in `liveToday.ts`), and it then stays counted whatever happens to its answers, its list or the lesson size.

`daysInRow` walks over the dates up to today. The first missed day of a week, Monday to Sunday, is free while a run is going: it keeps the run and adds nothing to it. A second missed day in that week ends the run. Today never ends it. Days are compared as dates, so a clock change or another time zone moves nothing. `runDisplay` shows the run from 2 days on, and otherwise the days that counted this calendar month. With **Days in a row** off in Settings → Cards and new words, `todayHistory` gives no run and no best run, a free day shows as missed, and Progress shows the days of the month. With words in Anki there is no list, but answers, texts and reading still count.

#### 5.7.10 Rungs and grammar scores

A word passes a rung (Understand, Build or Write) with right answers at it on 2 study days, whether or not it passed the rungs below (`OPEN_DAYS`, `passedRung`). A half-credit answer and a grammar topic answer do not count. Two days on which the word was remembered on its flashcard (5.7.9) pass Understand too. Build and Write come from exercises, in the day's lesson or in Practice. A word marked known or with a known card counts at Understand or higher, and a word keeps the rung of its hardest right answer from before the start day.

A grammar topic is **Not met**, **In progress** or **Mastered** (`grammarScore.ts`). It is Mastered after at least 10 answers with at least 80% of the last 20 right, and stays so down to 70%. After 30 days without an answer it is due for a refresh, and at least 75% right on that day keeps it Mastered. The day's grammar takes first the Mastered topics of your stop with no answer for 60 days, then the topics of stops you left that are not Mastered, then those In progress, then those Not met (`grammarTopicOrder`). When every topic is Mastered it takes those due for a refresh.

#### 5.7.11 What is stored

The day's list is a `TodayPlanned` event, so every device has the same one (`choosePlan` picks when two devices made one). The tables `today_plans`, `known_marks`, `word_rung`, `topic_score` and `study_day` are projections, made again from the log when needed. The first start of 0.5.0 on a device carries over once a lesson size of 5 or 15 from Practice, and New words a day as **Minutes a day, at most** (`carryOver.ts`).

### 5.8 Building a session (when you limit the skills)

This is for a choice of skills under **Practice options**. When only Listening is missing because the device has no Dutch voice, the lesson is made as in 5.7.

When you pick fewer skills under **Practice options**, a session first picks the words, then the (word, skill) pairs that are due or new, and then an exercise kind for each (`packages/core/src/practice/session.ts`, `apps/web/src/services/livePractice.ts`):

| Step          | Rule                                                                                                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Word pool     | due words, then never-practiced learning words (shakiest first, in 0.1-wide recall bands, random within a band), then other learning words, then known words: up to `min(120, max(60, 3 × size))` words     |
| Size          | the **Lesson size** in Settings                                                                                                                                                                             |
| 1. Due pairs  | most overdue first                                                                                                                                                                                          |
| 2. New pairs  | at most `max(⌈0.4 × size⌉, size − due)`. Ordered learning → known → seen → unknown, then lower `pKnown`, then more frequent. Round-robin: every word gets its first new skill before any word gets a second |
| Exercise kind | per skill, the least-used kind so far that the word supports                                                                                                                                                |
| Order         | where possible, never the same word twice in a row, and alternating skills                                                                                                                                  |

### 5.9 Research behind the lesson design

The numbers point into [References](#references).

| Decision                                                    | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recall, not re-showing                                      | after a week ~80% recalled when every pair kept being tested, 36% when learned pairs were only studied again, and 33% when they were dropped<sup>54</sup>                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Spread repetitions; once per lesson is the efficient choice | 839 assessments<sup>32</sup>; spaced recalls in one session +200%, three recalls in a row no better than one (26% vs 25%), and no spacing pattern (growing, equal, shrinking) better than another<sup>33</sup>; over 29 studies, spaced retrieval beat massed by g = 0.74, and growing gaps beat equal ones by g = 0.03<sup>34</sup>; in a second language, spaced beat massed by g = 0.80 at delayed tests<sup>27</sup>; one recall per session learns the most per minute, and more recalls learn more in total<sup>42</sup>; three later sessions against one: 56% against 38% recalled<sup>49</sup> |
| Hard enough, but likely to succeed                          | desirable difficulties<sup>44</sup>; a hard right answer beats an easy one, .54 vs .30 recalled at the final test<sup>31</sup>; ~85% right is best for binary tasks in theory<sup>22</sup>; for facts and vocabulary, targets from 65% to 94% work about equally well and 95% is too easy<sup>23,30</sup>; learners rate questions as about right at 35% errors<sup>55</sup>                                                                                                                                                                                                                            |
| Elo for picking exercises                                   | used in learning apps<sup>36</sup>; bigger models predict only a little better<sup>37,39</sup>; simple models hold up on small data<sup>40</sup>; classic models match deep knowledge tracing<sup>38</sup>; in Duolingo's shared task, neural models gained about 0.03 AUC from millions of answers<sup>56</sup>                                                                                                                                                                                                                                                                                        |
| English for beginners; meaning before production            | for word meanings, a translation works at least as well as a definition in the language you learn<sup>57</sup>; first-language glosses gave more learning than second-language glosses<sup>15</sup>, 7.6 against 6.2 of 10 words after five weeks in one study<sup>58</sup>; easy formats first, recall later<sup>41,42</sup>; for new grammar, understanding tasks beat production tasks on comprehension tests right after (d = 1.09), and the authors suggest them first for beginners<sup>59</sup>                                                                                                  |
| Producing the word (build, type)                            | writing the word in a sentence beat reading it in three glossed sentences on all 10 tests when each task took the time it needed, and reading won when time was equal<sup>46</sup>; for grammar, practice that makes you produce the form did a little better on later production tests (d = 0.21)<sup>59</sup>                                                                                                                                                                                                                                                                                         |
| Explain mistakes, link grammar                              | feedback, d = 0.48 over 435 studies, and d = 0.99 when it carries much information<sup>51</sup>; corrective feedback in a second language, d = 0.61 over 33 studies, and 0.54 a month or more later<sup>52</sup>; explicit grammar teaching d = 1.13 vs 0.54 for implicit<sup>3</sup>, for both simple and complex forms<sup>53</sup>                                                                                                                                                                                                                                                                   |
| Different sentences each time                               | contextual diversity, a meta-analysis, d = 0.44, mostly first-language studies<sup>45</sup>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Sentences of known words                                    | 98% coverage<sup>19</sup>; comprehension was 61% at 95% coverage, 68% at 98% and 75% at 100%<sup>7</sup>; the replication found the same steady rise but no 98% threshold<sup>20</sup>                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Words before the next page                                  | planned, not in the lesson yet<sup>35</sup>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Reading as the core, Practice as one part                   | Nation's four strands (meaning-focused input, meaning-focused output, language-focused learning and fluency development)<sup>60</sup>; incidental vocabulary learning<sup>61</sup>; glossing<sup>24</sup>; glossed reading: 45% of new words learned against 27% without glosses, and 33% against 20% on delayed tests<sup>15</sup>                                                                                                                                                                                                                                                                     |
| Listening to what you say                                   | Whisper base gets 28 to 33% of Dutch words wrong on read speech<sup>47</sup>; Whisper makes up text in about 1% of transcriptions<sup>48</sup>                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Synthetic voices are fine                                   | <sup>62</sup>                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| What Duolingo does                                          | half-life regression: error 0.128 vs 0.235 for Leitner, with the same ranking quality (AUC 0.54)<sup>6</sup>; reading and listening like 4 university semesters after a median of 112 hours, one group with no pretest or control<sup>63</sup>                                                                                                                                                                                                                                                                                                                                                          |

---

### 5.10 The route

**Your route** has four stops, one for each level (`STOPS`, `packages/core/src/route`), each with a lighthouse (`STOP_NAMES`): Westkapelle (A1), Scheveningen (A2), Egmond aan Zee (B1) and Terschelling (B2). `liveRoute.ts` works the goals out on each look.

**Where you start and where you are.** You start at the stop of the common-word level your profile starts from (`startStop`): levels 1 and 2 are A1, 3 and 4 are A2, 5 to 7 are B1 and the rest B2. You are at the highest stop you started at or moved on to (`placeOf`), so a move is never undone.

**The goals of a stop** (`stopGoals`):

- **Words.** In each part, 80% of the level's common words have to be at the part's rung or higher (`wordsGoal`). The earlier levels are asked again, one and two rungs further (`STAGGER`):

| Stop | Understand | Build    | Write    |
| ---- | ---------- | -------- | -------- |
| A1   | A1 words   |          |          |
| A2   | A2 words   | A1 words |          |
| B1   | B1 words   | A2 words | A1 words |
| B2   | B2 words   | B1 words | A2 words |

- **Grammar.** Every topic of the level that has exercises is Mastered (`practicableTopics`).
- **Reading.** 2,000, 5,000, 10,000 and 20,000 words read from A1 to B2 (`READING_WORDS`), in texts at or below the level of the stop. A text counts once, by the share of it that was seen, and in full from 90% on. A text without a level counts at your stop and at the stops behind you.

A word's rung is counted as in 5.7.10, so two days remembered on its flashcard count as Understand, and Build and Write need exercises. With your words in Anki there is no words goal.

**Reached, and going on.** The first time all goals of your stop, or of one you left, are full, a `RouteStopReached` event is written, and the stop stays reached when a goal drops later. The sheet for this shows once (`RouteStopSheetSeen`). You go on with a `RouteMovedOn` event. It is allowed once the stop is reached or its goals are full, or once no common word of the stop is left to start (`stopListUsedUp`). A stop you left with goals open keeps them. With your words in Anki no stop is ever reached.

**How long it takes** (`goalTimes`, `pace.ts`). No time is shown before 56 days of study with 20 days that counted. After a break of more than 56 days the count starts again (`paceStart`). Each goal's days come from your own pace: for words, the slowest part of the goal at the number of words that reached its rung in the last 8 weeks (words begun don't count, since they wait for their sentences); for grammar, the topics Mastered since the start; for reading, the words of the last 8 weeks. The range runs from 0.8 to 1.5 times the estimate (2 times for grammar) in whole months, and a goal whose range ends after 48 months has no time. The level takes as long as its slowest goal, and has no time when one of its goals has none.

## 6. Worked example: "Ik bel je morgen op."

Here _Ik bel je morgen op_ goes through the steps above, from the analysis to a first exercise. This is the real output of the pipeline (`analyze_texts`, with the dictionary installed; Zipf values from wordfreq 3.1.1):

| #   | Token  | Lemma        | Alternatives | POS   | Dependency           | Particle of | Zipf |
| --- | ------ | ------------ | ------------ | ----- | -------------------- | ----------- | ---- |
| 0   | Ik     | ik           |              | PRON  | nsubj                |             | 7.11 |
| 1   | bel    | **opbellen** | bellen       | VERB  | ROOT                 |             | 2.74 |
| 2   | je     | je           |              | PRON  | obj                  |             | 7.04 |
| 3   | morgen | morgen       |              | ADV   | advmod               |             | 5.31 |
| 4   | op     | op           |              | ADP   | **compound:prt** → 1 | **1**       | 7.12 |
| 5   | .      | .            |              | PUNCT | punct                |             | 0    |

spaCy attached `op` to `bel` as a particle, so rule 2.3(a) joined them into `opbellen`. The grammar detector reports _separable verbs_ on tokens 1 and 4: "«bel»…«op» is one verb: «opbellen», with the particle split off."

**Known or not.** The reader tries the keys `opbellen`, then `bel`, then `bellen`.

- **Your deck has `opbellen`.** Say it is an SM-2 card with a 30-day interval, last reviewed 10 days ago. Then `p = 0.9^(10/30) ≈ 0.965`. The card is mature (≥ 21 days) and `p ≥ 0.6`, so the word is **known**. As an FSRS card with decay 0.5 and a stability of 40 days, `R = (1 + (19/81)·10/40)^(−0.5) ≈ 0.972`, also known. The same SM-2 card left for 400 days gives `p ≈ 0.245`, and the word is back to **learning**.
- **Your deck only has `bellen`.** The alternative lemma matches, so _bel … op_ gets the state of `bellen`. This is a known limit: knowing the base verb is counted as knowing the separable verb.
- **Not in your cards.** The word is `new`, with a guess from its frequency (4.2). With a vocabulary of 1000 that is `σ(2.74 − 4.76) ≈ 0.12`. Its Zipf of 2.74 is below 3.0, the lowest the planner ever introduces (4.4), so the planner **glosses** it and never spends the new-word budget on it. In Gloss mode, with the dial above 0.05, the reader shows "to call (up) (to contact by telephone)" inline on _bel_, and the particle `op` gets no separate gloss.

**Coverage.** Four tokens are counted: _Ik, bel, je, morgen_. `op` is a detached particle, and `.` is not a word. _Ik_ and _je_ are pronouns, so they count as known even without a card (4.2). If _morgen_ is known with `pKnown ≈ 1` and _opbellen_ is not in your cards, the sentence's coverage is about (3 + 0.12)/4 = 0.78.

**Blanks.** None here. The sentence has only 5 words (blanks need at least 6), and if it opens a page it gets none anyway.

**Into Practice.** Say _opbellen_ is not in your cards and you look up _bel_ to see its meaning. The word becomes `seen` with `pKnown = 0.1` (section 3.6), and because you looked it up, it can go into a lesson (5.7). Start the lesson for the text you read last, and _opbellen_ is in it.

- **θ at the start** is `logit(0.1) ≈ −2.2`, minus 0.3 for the lookup today, so about −2.5.
- **Which step.** The word has no card and no right answers yet, so the one-step-up rule allows only step 1. It first shows as a "new word" card, which is not graded.
- **Which exercise.** With four choices `g = 0.25`. Meaning-choice (d = −2.0) gives `p = 0.25 + 0.75 · σ(−0.5) ≈ 0.53`, and word-choice (d = −1.6) gives about 0.47. Meaning-choice is closer to 0.85, so it is picked.
- **Which sentence, later.** Once the word has right answers at steps 1 and 2, building is allowed. _Ik bel je morgen op_ has 5 words, and _ik_, _je_ and _morgen_ are known, so it passes the building rule in 5.7.4.

---

## 7. Your cards

**In short.** If you don't use Anki, Vuurtoren keeps the cards itself. It plans the reviews with FSRS and, once there is enough history, tunes FSRS to your own answers. A blank in the reader can also answer a word's card. Reading a word or looking it up does not change when it comes back.

The learner model, the reader, Words, Practice and courses read these cards exactly as they read Anki cards in connected mode (section 3.4). Section 3.8 covers what Vuurtoren writes to Anki in connected mode.

### 7.1 Where cards come from

Cards come from a word you add while reading, an Anki package file, a move from Anki through AnkiConnect, or the starter words (7.2).

| Source                          | What comes in                                                                                                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Add to my words**             | a note of Vuurtoren's own type (Word, Gloss, Sentence, SentenceTranslation, Source) with one card, in the deck the language profile chooses                                                                    |
| **.apkg / .colpkg file**        | the chosen decks' notes, note types (fields, card templates, styling), cards, deck options, the full review log, and the images and sounds the notes use                                                       |
| **Move from Anki to Vuurtoren** | the same, read through AnkiConnect from the confirmed source decks and Vuurtoren's destination decks (`notesInfo`, `cardsInfo`, `getReviewsOfCards`, `findModelsByName`, `getDeckConfig`, `retrieveMediaFile`) |

**Package files** (`packages/anki/src/apkg/read.ts`). A package is a zip, and it comes in two layouts. The older layout holds `collection.anki2` or `collection.anki21`, a SQLite file whose `col` row carries note types, decks and deck options as JSON, and a `media` file mapping zip entries to names as JSON. The current layout holds `collection.anki21b`, compressed with zstd. In it, note types, fields, templates, decks and deck options have their own tables with protobuf blobs (note type kind, CSS, template front and back, a deck's options id, learning steps, relearning steps, new cards per day, maximum interval, target retention, FSRS-6 parameters). Its `media` is a zstd-compressed protobuf list, and each media file is compressed too.

Cards in a filtered deck are imported into their home deck. A review card's due day counts from the collection's creation day. The current schema declares text columns `COLLATE unicase`, a collation only Anki has. So Vuurtoren walks the schema table's pages and swaps it for `COLLATE binary ` (same length), in the schema's SQL only, never in note text. A package may unpack to at most 512 MB per file and 1 GB in all.

**Vocabulary fields** are found with the same detection as in connected mode (section 3.1), per deck and note type. When the language server is unreachable, field names decide (`Woord`/`Word`/`Front` for the word, `Betekenis`/`Meaning`/`Back` for the meaning, `Zin`/`Sentence`/`Example` for the sentence). Headwords become keys with the server's term analysis (section 3.2), or with `wordKey` without it. Notes of other types are imported and reviewed, but do not feed the learner model.

Notes and cards keep their Anki ids. Images up to 2 MB and sounds up to 8 MB are kept, and the import reports any it could not keep.

**A second import** (`newInImport` in `packages/db/src/second-import.ts`) adds new notes and cards as the first one does. For a card that is already held, or that went into another card, it writes only the answers Vuurtoren does not have yet (`NativeReviewsAdded`). An answer with the same second and rating counts once. A card without a new answer or another hold is left alone, so the same file or an older one changes nothing. All of an import is stored in one write.

- When Anki has every answer the card had in Vuurtoren, the card takes Anki's schedule and due date.
- Otherwise the memory is replayed from the answers of both, and the due date comes from the side that was answered last.
- "I know it" holds until the word is answered in Anki after it. Then the due date is Anki's.
- A card put on hold in Anki since the last import goes on hold here, and one taken off hold there comes back. A file in which no card has a schedule or a hold changes no hold. It stays as it is when it was changed in Vuurtoren since that import (its hold, "I know it", "Learn it again"), or answered in Vuurtoren later than the newest answer in Anki. An Undo of "I know it" is weighed by its time, like an answer. A card that the English to Dutch setting holds and Anki put on hold since stays on hold when the setting is turned on again. A card made of several is on hold when all of its studied cards in Anki are (`packages/db/src/cards-hold.ts`). Two files of a card with the same answers can't be told apart by age, so the one imported last decides.
- An answer you undid in Vuurtoren comes back when Anki has it too.
- After "Learn it again", only answers given in Anki after it count for the schedule. Older ones are added to the history, and the card stays new.
- A deleted card gets nothing from another device's import. It comes back only when you import its deck again.

Each device works the schedule out from its own log in the same order, so an import on one device and an answer on another end the same on both. An app older than 0.5.0 keeps the event and passes it on, and applies it after its update.

<a id="99-starter-words"></a>

### 7.2 Starter words

A new learner in native mode can start with the most common Dutch words. The list ships with the app (`content/starter/nl-5000.json`, CC BY-SA 4.0) and works offline.

**The list** (`server/nlp/scripts/build_starter.py`, rules in `server/nlp/src/vuurtoren_nlp/starter.py`):

1. **Ranking.** The 12,000 most frequent Dutch word forms of `wordfreq` (frequency per word form, from subtitles, Wikipedia, web text and more).
2. **Forms to lemmas.** Every Tatoeba sentence of the sentence pack is analyzed with the app's own spaCy pipeline, so each form gets its readings in context: "was" is read mostly as _zijn_ and now and then as _wassen_. A form's frequency is shared among its readings in proportion and summed per lemma. A form that never occurs in the sentences is analyzed on its own and takes the part of speech of its dictionary entry. A lemma without a dictionary entry takes the lemma the dictionary's forms table gives for the form; a word that is only an inflection of another ("Nederlanders", plural of _Nederlander_) becomes that word.
3. **Filters.** Out go: words with digits, single letters (except _u_), names (read as a proper noun more than half the time, unless the dictionary has them as an ordinary word: _september_, _maandag_, _Engels_), abbreviations, interjections other than everyday ones (_ja_, _nee_, _hallo_, _dank_ …), English words (at least 0.5 Zipf more frequent in English and hardly in the Dutch sentences), very short words never met in context, and lemmas without a dictionary entry or meaning. Number words (_twee_, _nul_) stay.
4. **What each word gets.** The 5000 highest lemmas are kept with their rank, part of speech (the most common reading) and article (nouns, from the dictionary). Each also gets the reader's short gloss, made with the same rules as `shortGloss`, with form-of senses resolved and the hand-written particle glosses (one test file holds both versions to the same cases). And each gets one example sentence with its English. Of the word's Tatoeba sentences, that is one of 5–10 words whose other words all rank at most 1000 after the word itself, and that shows the word as its lemma, with the lowest difficulty score (5.6). If there is none, it is the shortest. For 1,600 words the sentence in the list is not from Tatoeba but written for it (no `tatoeba` id), so every word has one.

**Levels** (`packages/anki/src/starter.ts`). Ranks 1–500, 501–1000 … are levels of 500 words, each a deck "Vuurtoren · Woorden 1–500" and so on. The list has 4,930 words after review, so there are ten levels (the last one shorter). Onboarding adds all of them, and so does **Add the most common words** in Settings → Cards and new words. A word becomes a note of Vuurtoren's word type with one new card, in order of rank. The note holds the word with its article, the gloss, the sentence with the word in bold, the translation, and the Tatoeba sentence number as source. Notes and cards have fixed ids from the rank, so adding a level again, or on two devices before they sync, gives the same cards once. A word the learner already has a card for is skipped.

**Second meanings.** A word with a second common meaning that the dictionary has (340 words, `second` in the list) gets a second card for that meaning, keyed as the reader keys it (`meaningKey` of the dictionary's sense, MEANING-1), with its own sentence. The card goes in the next level, at the word's rank plus 500, so the two meanings do not come in the same week. A second meaning that is a noun has its own article in the list ("weer": again, het weer: weather), and an older card shows that one. A learner who added the levels before gets these cards for the levels they hold, only for words they still have. In the reader, a meaning with a card of its own opens that card, and the word's untouched card stays the word's. Where Wiktionary lacks a second meaning ("zeker": presumably), the dictionary build adds it from `server/nlp/src/vuurtoren_nlp/added-senses-nl.json`, second in its entry, so the reader shows it and keys it like the card (32 senses). The reader knows these once the dictionary pack is rebuilt.

**Corrections after a word shipped.** `content/starter/nl-5000-revisions.json` lists the words whose card changed, with the English and sentence each had before. Once a session the app looks for notes that still have one of those texts and sends one `NativeNotesRevised` event with the new text. The event changes a note only while it still has the old text, so a meaning the learner chose since stays, and a second device sending the same event changes nothing. The card keeps its reviews. Words marked `reset` (the old English was wrong) start again as new cards.

**One level at a time.** Starter decks are created with no new cards a day, and Vuurtoren opens none. A device on 0.4.x that syncs opens its own. The day's new words follow the learner's stop on the route.

**Where new words start.** Onboarding asks how much Dutch you know (A1, A2 or B1), and new words start at the first level of that stop (`firstLevelOf`). With cards you bring, the stop is the first one of which you know less than 80% of the words (`foundStart`). The optional **Check your level** suggests a start instead. It shows up to 20 words from four frequency bands and marks the ones you know as known, like **I know it** in Words. **Start new words from level** in Settings → Cards and new words keeps the start level in the language profile (`starterFrom`). The levels below it are there, and the day's new words start from that level. Words the learner already knows show up in the reader's evidence as they read, which can make them learning but never known (section 3.7). Settings also adds any level that is missing.

**Audio.** Every word and example sentence of the list, and every sentence and paragraph of the bundled stories, has a recorded clip in the `audio-nl` pack, in a female and a male voice. A clip is named by its text, so nothing needs to map words to files. A word's clip is `word-<first 16 hex digits of sha1(text)>`, where the text is "<article> <word>" for nouns ("het huis", "de/het idee") and the word alone otherwise. An example sentence's clip is `sentence-<sha1(sentence)[:16]>`, for the sentence as written (`clip_id` in `server/nlp/scripts/tts_elevenlabs.py`, used by `tts_google.py`; `packages/anki/src/audio.ts`). The app hashes with WebCrypto, and one fixture, `server/nlp/tests/fixtures/audio-ids.json`, holds both sides to the same ids.

Starter notes keep the ids they were made with (`audio`, `sentenceAudio`), so editing a note's text later keeps its sound. Other notes get ids from their word and sentence, and those find a clip only when the text is a starter word or sentence. The reader asks for a clip for every sentence, and story sentences have one. Playback uses the clip in the chosen voice, else the system's Dutch voice, else nothing. In the reader, the inspected word uses the clip only when it stands in its dictionary form.

### 7.3 The scheduler

The scheduler decides when each card comes back, and in what order the cards of a day are shown. It is `packages/core/src/native/schedule.ts`, on `ts-fsrs` (FSRS-6, 21 parameters<sup>4</sup>). FSRS grew out of the memory model and scheduler of Ye, Su and Cao<sup>64</sup>. On an open benchmark of Anki reviews, FSRS-6 predicts recall with a log loss of 0.346, against 0.469 for half-life regression, where lower is better<sup>65</sup>.

| Setting          | Value                                                                                                                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parameters       | the learner's tuned ones (7.4); before the first tuning, Anki's own FSRS-6 parameters when the imported preset had them, else the FSRS-6 defaults                                                                                                  |
| Target retention | per deck, default 0.9 (between 0.7 and 0.99)                                                                                                                                                                                                       |
| Learning steps   | per deck, default 1 min and 10 min                                                                                                                                                                                                                 |
| Relearning steps | per deck, default 10 min                                                                                                                                                                                                                           |
| Maximum interval | per deck, default 36,500 days                                                                                                                                                                                                                      |
| New words a day  | no setting of its own: Today takes them from **Minutes a day, at most** (Settings → Cards and new words, default 20), at least 3 while there are any, up to half as many as the minutes and more when nothing is due; counted from 4:00 local time |
| Spread           | answers of 3 days and more land on the lightest day within ts-fsrs's fuzz range (7.3.1), and the buttons show that day; replays use the plain interval                                                                                             |

Imported decks bring their own steps and target retention.

**Imported memory.** Each card's review log is replayed through the scheduler, oldest first, without fuzz, so stability and difficulty are what FSRS makes of the whole history. Manual changes (rescheduling, set due date) are not answers and are skipped. A manual entry followed by learning answers is a reset, and it starts the card over. A review card keeps the due date and interval Anki gave it. A reviewed card without any history gets its interval as stability and difficulty 5.

**Queue** (`nativePlannedQueue` in `packages/db/src/cards.ts`). It works like Anki's. A card in a learning or relearning step comes first as soon as its step is due, so a new word you pressed Again on comes back after its minute. Then come the cards of the day's list (5.7.9) that have no answer today, in the order of the list. A card in a step is read from its own schedule, so it comes back after a reload and on your other devices too. It comes back until its steps are done, however often you miss it. A card whose steps are not done when you stop is due the next study day, at the step where it was.

When nothing else is left, cards whose step ends in the next 20 minutes come forward (`LEARN_AHEAD_MS`). The card you just answered lets another waiting card go first. A longer step does not keep the day open. Hard on a learning step also works as in Anki: halfway between the first two steps on the first step, and the same step again on a later one (`hardMinutes` in `packages/core/src/native/schedule.ts`).

**Related cards apart.** Once a card of a note, or of another note of the same word (same key), is answered on a study day, that note's and word's other new and review cards wait for the next day. In one session only the first of them is offered. Learning and relearning steps go on. The day's list and the **Review** row on Words follow the same rule.

**Answering** (`answerCard`): Again, Hard, Good, Easy are FSRS ratings 1–4. The event stores the card's schedule before and after the answer. So the log replays without the scheduler, and an undo restores the earlier state exactly. When another device answered the card after it, the card is replayed instead (7.6). The buttons show when each rating brings the card back, in minutes for a step and in days after it.

**Steps and days** (`answerCard`, as in Anki). A step runs within the study day. One that passes 4:00 is due when the study day it ends on starts, so a step of 3 days is due 3 study days later. In a deck without steps, Again, Hard or Good with an FSRS interval under half a day keeps the card in learning or relearning for that interval, unless parameter 17 or 18 (counted from 0) is 0. After its last step a card gets its FSRS days, and it is due the next study day at the earliest (`cardNotBefore`). The FSRS days of Hard, Good and Easy are at least a day apart for a review, and Easy is always at least a day later than Good, up to the maximum interval. After the spread (7.3.1) Hard and Good can share a day. A passed review keeps at least the days it had when they fall within the fuzz range of its new FSRS interval, taken before rounding. FSRS counts the study days since the last answer back from the end of the day the answer was given on. The event keeps that moment (`notBefore`), so a replay in another time zone counts the same. Before 0.5.4 a step of minutes waited until the next day. A card saved like that gets its FSRS days at its next Hard, Good or Easy.

#### 7.3.1 Workload

The workload rules keep the number of reviews even from day to day.

- **Load balancing** (`balanceInterval` in `packages/core/src/native/workload.ts`). A review answer of 3 days or more can land anywhere in the range ts-fsrs's fuzz allows (`get_fuzz_range`, for 20 days about 17–23). Vuurtoren picks the day with the fewest review cards already due (`nativeDueCounts`), and ties go to the planned interval. So cards answered alike spread out by themselves, without randomness. The days keep the order of the buttons, as in Anki: Good is not before Hard, and Easy is at least a day after Good (`balanceAnswers`). Hard and Good stay a day under the maximum interval, so Easy has a day left, except where that maximum is under 3 days. The buttons and the answer take their day from the same function (`balanced` in `apps/web/src/services/liveNative.ts`). Review reads the cards due once per card, when its answer shows.
- **Review days** (Settings): each weekday takes its normal, reduced (half) or minimum share. The cost of a day is (cards due + 1) ÷ its share. A minimum day gets a card only when every day in the range is a minimum day.
- **Expected load.** Next to each target recall, Settings shows about how many reviews a day it means for the cards you have now. That is, for each review card, one review per interval at that recall (FSRS-6: t = S/F · (R^(−1/decay) − 1), F = 0.9^(−1/decay) − 1, capped by the maximum interval).

### 7.4 Tuning to you

FSRS has parameters that describe how your memory works. Vuurtoren learns them from your own review history, and keeps new ones only when they predict your answers better than the ones in use.

The FSRS optimizer is `fsrs-rs` compiled to WebAssembly (`@open-spaced-repetition/binding-wasm32-wasip1`), run in a worker on the device (`apps/web/src/native/`). It trains on the whole review history, both imported and answered in Vuurtoren.

1. Each card's answers become a sequence of ratings with whole study days between them (a study day starts at 4:00 local time). A card counts only when its history starts with a learning answer. A reset starts a new sequence, and manual entries are left out (`trainingSequences`).
2. Every answer given on a later study day than the one before is one training item: that answer with the card's whole history before it, same-day learning steps included.
3. The optimizer trains FSRS-6 parameters with short-term memory enabled. It needs at least 50 such answers.
4. The new and the current parameters are scored on the same items, with log loss and RMSE (binned), where lower is better. The new ones are used only when their log loss is lower, and otherwise the current ones stay.
5. With new parameters, every card with a complete history is replayed again for its stability and difficulty. Due dates stay as they are. Only the new stability and difficulty are recorded, with the parameters and the card's last answer. A card answered since (on another device) keeps that answer, and a card whose parameters were replaced meanwhile (another device tuned too) is left as it is.

It runs by itself when the app opens. The first time is once the history holds 400 answers. After that it runs every 30 days (when there are new answers) or after 500 new answers, but not within a day of the last tuning on any device. **Optimize now** in Settings runs it at once and shows the reviews used and the log loss and RMSE before and after.

**Practice skills** are tuned the same way, each on its own answers (`practiceTuning.ts` in `apps/web/src/services`, `packages/core/src/practice/tuning.ts`). A word's first answer in a skill counts as its learning answer, and the same rule decides when, first at 400 answers and then every 30 days or after 500 new answers. The parameters are stored like the cards', under the key `<language>:practice:<skill>`. The check runs 20 s after the app starts or when a lesson opens, whichever is first. New parameters are saved together and apply from the next lesson, and earlier practice answers are not replayed.

### 7.5 Word commands

The word buttons are the same as in connected mode (section 3.8), but they act on Vuurtoren's own cards.

| Button              | What happens to Vuurtoren's cards                                                      |
| ------------------- | -------------------------------------------------------------------------------------- |
| **Add to my words** | a new note and card (section 7.1), new in the queue's first place                      |
| **Learn next**      | the word's new cards move to the front of the new queue and are unsuspended            |
| **Mark known**      | the cards get a mature interval of 21–35 days (the word is added first if it has none) |

#### 7.5.1 One memory per word

In native mode, one word has one memory state. Only the review screen and the reader's blanks grade its card. Exercises grade none, also those of the day's lesson.

| What you do                              | What happens to the word's review card                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Answer a **reader blank** (first answer) | when the card is due today: wrong is Again, right after a letter hint is Hard, right is Good; a wrong answer also answers a card that is not due yet |

- A card gets at most one answer a day from a blank, also when you answered it on the review screen first (`evidence` in `apps/web/src/services/liveNative.ts`). A blank answers only review cards, and suspended cards are left alone.
- These answers are reviews (source `cloze`, and `practice` for the lessons of apps up to 0.5.2), so the optimizer trains on them.
- Reading a word without a lookup is not recall, and neither is a lookup, so neither moves a review date. A lookup still makes a new word `seen` (3.6) and counts for Practice (5.7.2). A word looked up after the answer in the day's lesson comes first among the next new words, or first among the due ones (5.7.9).

### 7.6 The review screen

You see the front, then press Space or **Show answer**, then Again / Hard / Good / Easy (keys 1–4, and Space or Enter is Good).

From Today, Review shows the flashcards of the day's list, or those of the open round (5.7.9), and ends with the lesson that comes next or with the end of the day. The × goes back to Today. A card is one item however many answers it takes: the row over it counts the cards whose steps are done as answered, those in a step as to retry, and the others as to go (`reviewCounts.ts`). The bar fills with the first of these. A new word's first flashcard has **I know it**, with Undo. A word of the list without a card shows as a new card, and its first answer writes note, card and answer in one write (`wordCards.ts`), with an id made from the word, so two devices make the same card. A word without English gets no card and leaves the day. When only the server can give the English and it can't be reached, Review says so and keeps the word open.

A swipe answers too, also on the front: left is Again, right is Good, up is Easy and down is Hard (`useSwipe`). It counts past 90 px, or as a quick flick past 28 px, along the larger of the two directions. A shorter drag springs back. A card too long for the screen scrolls up and down inside itself, so a drag up or down on it gives no answer. A swipe that starts within 24 px of the top of the page is left to the system, where Android opens the notification shade.

Z or **Undo** takes back the latest answer, then the one before, also after a reload or on another day. It takes back the newest answer given on the review screen of this device (`nativeLastReview`), as long as no later answer to that card came from another device. The card comes back with its answer hidden. When another device's answer to the card arrives after an undo, the card is replayed from its remaining answers in order, so that answer still counts.

A vocabulary card whose template shows the word on the front is laid out by Vuurtoren, with the word and its sentence on the front, and the meaning and the sentence translation on the back. Clozes and other templates are rendered from the note type's own template (fields, conditional sections, `FrontSide`, clozes, hints). They are shown through an allow-list sanitizer that keeps formatting tags only, with no scripts, styles, frames, forms or event handlers, and only the card's own images. Sounds get a play button. After the answer, a sentence with the word from your own texts is shown when one exists.

**Your words and your reviews.** In native mode Words has a **Due** view. It lists the words with a card due now (`nativeDueKeys`) and the words of the day's list that have no card yet, earliest first, each with how long it has been due. With a source chosen, it shows only that text's, unit's or session's words. The word inspector lists the word's latest ten answers under **Your reviews**, with the day, the answer and the interval it gave. These come from the card's history replayed, and the latest answer shows the due date the card really got. The activity behind Progress counts the reviews answered in Vuurtoren per day; an undone answer does not count.

### 7.7 Export to .apkg

You can take your cards back to Anki as a package file. `writeAnkiPackage` (`packages/anki/src/apkg/write.ts`) writes the older package layout, which every Anki since 2.1 imports. That is `collection.anki21` (schema 11, with note types, decks and deck options as JSON in `col`) and `media` as JSON. What goes in:

| Vuurtoren               | In the package                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Note types              | imported ones keep their Anki id; Vuurtoren's own word type has a fixed id, so exports and re-imports update the same type                                                      |
| Notes                   | their ids, fields and tags; a guid from the note id, so importing a newer export updates the notes instead of doubling them                                                     |
| Decks and their parents | the deck options (steps, limits, maximum interval, target retention) and the FSRS-6 parameters in use, one preset per deck                                                      |
| Cards                   | new cards in their new-queue order; learning cards with their step and due time; review cards with their due day and interval; FSRS stability and difficulty in the card's data |
| History                 | every answer, with the interval it gave (the history replayed without fuzz); manual changes as manual entries                                                                   |
| Media                   | the images and sounds the notes and templates use                                                                                                                               |

Checked by importing the file into a fresh collection with Anki 26.08: cards, due days, memory state, history and deck presets come through.

### 7.8 Move to Anki

A learner who started in native mode can move to Anki and keep going there. `moveToAnki` (`packages/anki/src/toAnki.ts`) does it once, through AnkiConnect:

1. `notesInfo` runs on every note, and notes Anki already has (they came from Anki and kept their ids) are not added.
2. The others are added as **Vuurtoren Word** notes in their deck, tagged `vuurtoren::moved`. A Vuurtoren note keeps its fields, and an imported vocabulary note maps its word, meaning, sentence and translation fields onto Vuurtoren's. A note with several cards becomes one card, standing for its most advanced card. Notes of other types without a word are left out. If an earlier move stopped halfway, the words it already added are found again (tag `vuurtoren::moved`, same deck and word), and they are scheduled now instead of being added twice. So after a failure you can try again. The notes' own pictures and sounds are sent first (`toAnkiMedia.ts`, `storeMediaFile`), and their tags go into Picture. A Vuurtoren Word note type that Anki already had without that field stays as it is, and the tags go into Source. A file Anki already has is not sent again, and when Anki has another file with the same name, ours gets a name with a hash of its content. The message at the end counts the files that could not be sent.
3. Each card reviewed in Vuurtoren gets `setDueDate "N!"`, which makes it due on the same study day, with that gap (N days) as its interval. A card due today or overdue gets `"0!"`, so it is due today in Anki too, and `setSpecificValueOfCard` then gives it back its interval from Vuurtoren (Anki would leave it at 1 day). New and learning cards are new in Anki. Suspended cards are suspended. If Anki refuses the due dates, the move stops with an error, and nothing changes in Vuurtoren.
4. **With history (experimental):** `setSpecificValueOfCard` sets the exact interval, reviews and lapses, and `insertReviews` writes every answer with its real time and the interval it gave (the history replayed without fuzz, as in the export). Answers Anki already holds (`getReviewsOfCards`) are not written twice. Anki computes FSRS memory from this history when its deck options are saved or optimized.
5. The profile becomes connected and reads the moved decks (Vuurtoren's note type and fields), and an Anki sync runs. Vuurtoren's own cards stay in its database, unused.

---

## 8. Where AI is optional

Reading, flashcards and the regular exercises work without an AI provider, because the language server finds word forms, detects grammar and translates sentences with local models.

With a provider configured, you can ask for new text or explanations. **Use it** sends the sentence you wrote to the provider, which checks how you used the target word. Vuurtoren uses the result when it schedules the next exercise (`livePractice.ts`, `answerExercise`). With **English from AI** on, the texts you add go to the provider for their English (section 4.12). See the [AI guide](../ai.md) for what each feature sends.

**How generated text is checked.** Vuurtoren validates generated material before using it (`packages/ai/src`).

- **Talk and stories** (`conversation.ts`, `story.ts`). The language server analyzes the text, and Vuurtoren works out how much of it you know. If that is more than 3 points below your target (and never below 90%), it asks for one rewrite and names the words that were too hard. For a story, the new words you asked for don't count against it. The rewrite is only kept if it's better, and words you still don't know get a translation.
- **Example sentences** (`examples.ts`), up to 8 words per Practice session and 5 sentences each. A sentence is only kept if the word is really in it, you know at least 90% of it with at most one unknown word, no other target word slips in, and it has 4 to 14 words. For a grammar topic, the grammar detector must also find the rule. Failed tries are saved too, so a hard word isn't tried again every session.
- **Unit exercises** (`unitExercises.ts`: gap fills, sentence building, a text with questions) are checked the same way, and then graded by the book's own checkers.

**The key.** The provider key is stored on the device only. With a passphrase it is encrypted with AES-GCM, with a key from PBKDF2 (SHA-256, 250,000 iterations) (`keystore.ts`).

---

## 9. Sync

**In short.** Every change you make is saved as a small event. Each device writes its own events to the place you sync through, locked before they leave, and reads the events of your other devices. If you review on two devices, the reviews are added together, so one doesn't overwrite the other.

The code is in `packages/db/src/sync/`.

### 9.1 What travels

Every change is an event in the append-only log, and the events are what sync carries. A device sends **its own** events, oldest first, in segments of at most 2,000 events and 4 MiB of JSON (a larger single event goes alone). It imports the other devices' files. Images and sounds the events refer to (covers, card media) travel as blobs. A text's analysis, its grammar hits and the English of its sentences are not events, so they travel as [text bundles](architecture.md#a-vuurtoren-server). Per-device bookkeeping (what was sent, what was received from each device, blobs known to be in the place, files set aside) stays on the device.

### 9.2 Where the devices meet

The devices meet in the place the user chose in the setup list (the **sync option**). It is one of four:

- **A Vuurtoren server** (`/api/sync`). A sync token gives access to that server's sync and its language server, and nothing else. A device gets its own sync token by trading a pairing code from the server's page, or by signing in with the server's username and password. It keeps the token in its key store.
- **A folder you already sync** (desktop app). Writes go to a temporary file and are renamed, and links inside the folder are not followed.
- **WebDAV** (desktop app), with PROPFIND, PUT and MKCOL. The app sends the requests itself, so no CORS setup is needed, and it asks once before it sends to a new address.
- **Your computer** (Connect a phone). The computer answers the phone like a Vuurtoren server, over HTTPS pinned to the certificate in its QR code, from its own folder or the one it syncs.

Requests skip the browser cache. The store of a place is built once and kept while the place stays the same.

**Messages name the place.** Each store carries its kind, and `placeName` (`place.ts`) gives the words a message uses: your server, your computer, the folder, the WebDAV address ("Cannot reach your server"). The "this" form points at the place being set up ("This server already holds Vuurtoren sync data", "There is no sync data in this folder yet"). The server and the computer answer with "this server" and "your computer", since each is the place. A computer whose phones must move does not know where to, so it says "another sync option".

Every place holds the same files:

| Path                                              | What it holds                                                                            |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `vuurtoren/vault.json`                            | the data key under the passphrase and recovery-key locks, and a check value              |
| `vuurtoren/devices/<device>/<lastId>.kev`         | events of one device after the previous file, up to `lastId`                             |
| `vuurtoren/devices/<device>/<lastId>.base.kev`    | a part: older events of the device merged into one file (Folding, below), up to `lastId` |
| `vuurtoren/devices/<device>/<lastId>.refused.kev` | events the other devices refused after a restore with 0.4.9 or older, sent again         |
| `vuurtoren/devices/<device>/device.kev`           | the device's name and when it last wrote it                                              |
| `vuurtoren/devices/<device>/analyses/<hmac>.kan`  | a text bundle: a text's analysis, as this device made it                                 |
| `vuurtoren/blobs/<hmac>.kbl`                      | an image or sound                                                                        |

Apart from Start (9.6), a device writes only its own folder and blobs (named by content), so services that copy files around (Syncthing, Dropbox, iCloud Drive) never see two devices write one file. Each file names the range it holds (`after`, `last`). A reader checks it against the file's name and takes its cursor from it. A file whose earlier neighbor has not arrived yet waits, and after a day it is taken anyway.

**Folding.** A device merges its older segment files into a few larger files (parts), so its folder does not grow forever. Past 100 segment files, a device folds its older half (after compaction, 9.5) into parts of about 8 MiB that end where existing files end, and removes those segments. The parts before stay as they are. Only when compaction removed something, and at most every tenth fold, everything is folded again. A device that keeps up reads the segments that stay and never a part. One that was away reads only the parts after its cursor, and a new device reads all parts, then the segments.

**Limits.** No file over 60 MiB of JSON is written (a single change that big stays on its device and is reported). Unpacking stops at 64 MiB, and parts stay at most 16 MiB, so the 64 MiB limit holds everywhere. `device.kev` is written when something was sent, and otherwise at most hourly. Names are cut at 64 characters.

**When something is wrong.** A file that does not open is tried again for an hour, and then set aside. It is recorded with its reason in the sync state, reported in the sync's summary and listed in Settings → Your devices, and the other files of that device follow. The other devices go on meanwhile. An event a projection cannot apply stays in the log and is reported, and the others apply. A file from a newer Vuurtoren waits for the update.

### 9.3 Encryption

Everything is locked on the device before it goes to the place, so whoever stores it never sees any content. A random **data key** (64 bytes) seals every file. It is an AES-256-GCM key and an HMAC-SHA256 key for blob names, so the names do not reveal what a file holds. A file is `KSY2` + a random 12-byte IV + ciphertext (segments gzipped first), sealed with its path as additional data, so a file copied or renamed there does not open. Files in the first format (`KSY1`, no path) open too. The vault holds the data key under two **locks**:

| Lock         | Key from                                                         |
| ------------ | ---------------------------------------------------------------- |
| passphrase   | Argon2id, 64 MiB, 3 passes, one lane, a random 16-byte salt      |
| recovery key | 160 random bits (32 letters and digits, shown once), HKDF-SHA256 |

- **Changing the passphrase** re-locks the data key. No file is encrypted again, and other devices keep syncing with the key they hold. It asks for the current passphrase or the recovery key first. A new recovery key replaces the old one.
- The passphrase and the recovery key are never stored, and the data key is kept in the device's key store (9.6). A new vault is written only after its data key is kept, so no vault exists that no device can open. A recovery key that is not confirmed as saved waits in the tab's session storage, so a reload shows it again.
- A passphrase is locked without the spaces around it. One that reads like a recovery key is refused. To open the vault, the recovery lock is tried first, then the passphrase lock.
- `vault.json` is checked before use: its shape, Argon2id at most 1 GiB and 10 passes, PBKDF2 at most 10 million rounds.
- A vault in the first format (PBKDF2-SHA256, 600,000 rounds, the key derived from the passphrase) opens too. Changing its passphrase turns it into the current format with that key as its data key, so no file changes.
- Whoever stores the place can see the number of devices, file sizes and when files were written, but not any content. A changed file is refused (GCM). They can still delete files or serve older ones, so keep backups.

### 9.4 Order and conflicts

Devices change things at the same time, so every device needs to put all events in the same order and reach the same state. Events carry a hybrid logical clock (milliseconds, a counter, the device). Imported events newer than the end of the log are applied there. Otherwise the projections are rebuilt from the whole log in clock order, once per sync however many files came in (a replay cut short is done when the app next opens). In the browser the replay runs inside the database worker, and the computer and phone app send its statements in batches (`replay.ts` in `packages/db/src`). Either way every device reaches the same state:

- **Latest wins** for settings, the language profile, word marks, deck options and a text's details. The last event in clock order sets them.
- **Merge** for reviews and answers, which add up. An answer to a native card stores the card's schedule before it. When the card has changed since (answered on another device), the answer is applied to the card as it is then (FSRS, without fuzz), so both answers count.
- **Intent** for other changes to native cards. New memory after tuning and an undo say what to do, and they are applied to the card as it is when they apply (sections 7.4 and 7.6). So neither undoes an answer from another device. Mark known and Learn next set the card (a mature schedule, a place in the new queue), and the latest wins.
- **Merged answers depend on the scheduler.** A merged answer is computed whenever the log is replayed, with this app's FSRS and the parameters in use then. Devices on app versions whose scheduler differs can disagree slightly on such a card until its next answer. An answer that is not merged stores its result and replays the same everywhere.
- **Event versions.** Each event type has a payload version. An event newer than this app understands is stored and passed on, but not applied, and once the app is updated it applies it.

An incoming event must have an id and a clock as Vuurtoren makes them (a ULID, and a clock with 15 + 5 padded digits and the event's own device). It must be at most a day ahead of this device's clock, and it must not carry this device's id. New ids follow this device's own newest event, never another device's.

### 9.5 Compaction

`compact()` keeps the log small. It removes what later events made useless, without changing any projection. That is Anki snapshots older than the newest of their language (each replaces the last), and the analyses and the content of deleted texts (the import stays, emptied). A story or news text opened again after its newest delete (in replay order: hlc, then id) has the same id, so for it only what came before that delete goes, and what came after stays. For each highlight or bookmark it keeps the newest add, and the newest note set, color set and removal after that add. When a removal is the newest event, only that removal stays, as a tombstone, so a device that still has the add removes it too. The annotation events of a deleted text go by the same rule.

### 9.6 When it runs

Sync runs by itself, often enough that an open device sees another device's changes quickly:

| When                     | What                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------- |
| the app opens            | one sync                                                                           |
| a local change           | the log's head is read every 5 s; once it has not changed for 5 s, a sync sends it |
| focus, back in view      | a sync, unless one ran in the last 5 s                                             |
| every 15 s while visible | a sync, to pull what other devices sent                                            |
| hidden or closed         | a sync whenever something is not sent yet                                          |

So a change on one open device shows on another open device within about 5 to 20 seconds. After a failed sync nothing runs by itself for 15 seconds. After a 429 no automatic sync runs until its Retry-After has passed, and after a WebDAV 403 none runs for 15 minutes. During a practice session (a screen holds sync) nothing runs, and what was asked runs when the hold ends.

On closing, the desktop app holds the window's close request, the page syncs (at most about 5 s), and then it lets the window close. In a browser the sync starts when the page is hidden, and the page lets go of its database only after it (at most 3 s). Hidden and closed both ask for a sync, and one sync answers both.

When changes came in, the services drop their caches and every screen refetches, also when the sync failed after some files came in. A sync that fails keeps its reason for Settings and shows in the top bar's indicator, and changes stay on the device until the next sync. The indicator says the place can't be reached only when no answer came; any answer, such as a full sync space, says the sync did not finish. Files that sync is waiting for or has set aside are kept with their status and listed in Settings → Your devices.

When the key store has no key for the place, sync stops by itself and Settings asks for the passphrase (or recovery key), which brings the key back. Sync also stops when the place refuses the device's sign-in, and when the place answers and this device's sync data is not there (`SyncStatus.stopped`). A vault that the device's key does not open is different sync data on any place. A missing vault counts only on a Vuurtoren server that also lists its files, because a folder may still be copying, and WebDAV or a computer can serve such a folder. After that nothing syncs by itself. Only for different or missing data the app looks once when it starts, so a device goes on when its data was put back. Setting up, a sync, unlocking, a passphrase change and Stop run one at a time, so Stop during a setup stays stopped.

**Setting up** asks which device this is. **Start syncing from this device** (the first device) refuses a place that already holds a vault or device folders. It writes `vault.json`, reads it back, and only then shows the recovery key. **Join your synced data** never writes a vault. If the first device's files haven't arrived yet (a synced folder still copying, or this device points at another folder or address), it says that there is no sync data there yet. Once the place is open, sync stays set up even when the first sync does not finish, and the recovery key is shown all the same. Passphrase changes and new recovery keys read `vault.json` back too.

**Start** then writes every event the device holds, each device's in that device's folder, with the blobs they use (`seedSyncData`). So a device that joins later also gets what came from devices that never join again, such as a lost phone. The device's own folder goes first. Only the devices that sync there are listed, because the others' names are not written. A place that refuses another device's folder (an older server, your computer) leaves that device out, and Start goes on. A Start that stops halfway starts the fill again at the next sync. When a device whose folder was filled joins, it goes on after the last file there and sends only what that file does not hold, so nothing is lost or sent twice.

**A restored backup** gets a new device id (two devices restored from one backup never share one). Its events not yet sent move to the new id (same event ids, so a device that has them skips them), so they still reach the other devices. Their clocks name the new id too, because a device refuses an event whose clock names another device. The events it had sent stay under the old id, and Start writes them in the old id's folder. Up to 0.4.9 a restore left the old id in the clocks, and the other devices refused those events. A device with such events sends them again once, as `<lastId>.refused.kev` in its own folder. Devices from the next version on read that file, and older ones leave it alone.

**On a Vuurtoren server** a sync token belongs to one device. The first device folder it writes is its own, and it writes only to that folder and to the blobs. It may create `vault.json` when there is none. Replacing it needs the server's token or the sync token that made it. When no sync token holds that right (after Start new sync or Put back), the first sync token to write the vault takes it. The sync token that made the vault may also write a device folder that no token owns, and never one that another token owns. A device that connects again takes its folder over with its new token. Stop syncing gives the device's token back (`DELETE /api/sync/token`), and a token can give back only itself. When it held the right to replace the vault, the next device to write the vault takes it. Offline, or on an older server, the token stays until **Remove**. A server keeps at most 20 sync tokens. All sync files share a quota (`VUURTOREN_SYNC_QUOTA_MB`, 2 GB). With sign-in off the server refuses a request from another site. A site in `VUURTOREN_ALLOWED_ORIGINS` is let through only when the browser does not mark the request cross-site (a subdomain of the server's own site, for example), because a request with `Sec-Fetch-Site: cross-site` is refused before the list is read.

**A lost device** keeps the data key. Revoking its sync token closes a Vuurtoren server to it. To be safe, start new sync data in a new place with a new passphrase and join it from the other devices (a new vault starts every device's bookkeeping over).

---

## 10. Where the Dutch rules live

Every rule about Dutch is in one of two places, so a correction is made once.

**On the device** (`packages/core/src/nl/`, exported from `@app/core`), each with its tests next to it:

- `contextGloss.ts`: what a word means here, before the dictionary (possessives, _ze_, _het_, names, diminutives, a detached particle that belongs to its verb). Section 2.4.
- `pairText.ts`: what the English words paired with a word say together. Section 4.7.
- `formLine.ts`: the line about a word's form on its card (plural, past tense, de or het).
- `sentenceFrame.ts`: how a sentence is built, part by part (the Sentence tab, 4.8), with its test cases (`frames.cases.ts`) and their tokens (`frames.fixture.json`, made by `apps/web/scripts/frames-fixture.mjs` from a running language server).

**On the language server** (`server/nlp/src/vuurtoren_nlp/`): the word lists are data, one file per list in `rules/nl/` (`*.txt` one entry per line, `*.tsv` a pair per line; `#` starts a comment), read through `rules.words()` and `rules.pairs()`. `tests/test_rules.py` checks that each loads, has no entry twice, and is used. The rules that use them are code in these modules:

- `compound.py`: `suffix_heads.txt`
- `derive.py`: `abstract.txt`, `numbers.tsv`, `particles.txt`
- `grammar.py`: `days.txt`, `diminutive_endings.txt`, `indefinites.txt`, `inseparable_verbs.txt`, `ipp_verbs.txt`, `irregular_plurals.txt`, `locative_advs.txt`, `locative_preps.txt`, `months.txt`, `not_adjectives.txt`, `not_comparison.txt`, `not_places.txt`, `not_pronominal.txt`, `object_forms.txt`, `place_nouns.txt`, `possessives.txt`, `pronominal_preps.txt`, `quantity_subjects.txt`, `speech_verbs.txt`, `subject_pronouns.txt`, `subordinators.txt`, `topic_adverbs.txt`, `wh_words.txt`, `zijn_verbs.txt`
- `grammar_examples.py`: `example_ids.txt` (Tatoeba sentence ids, section 2.8)
- `nl.py`: `r_prepositions.txt`
- `pipeline.py`: `words_not_abbreviations.txt`
- `wordforms.py`: `excluded.txt`

The grammar detectors are in `grammar.py` (section 2.8), and the dictionary's choices in `dictionary.py`.

---

## References

1. [de Kok et al. 2020](https://hdl.handle.net/10900/119167), sticker2.
2. de Kok & Pütz 2020, _CLIN Journal_ 10.
3. [Norris & Ortega 2000](https://doi.org/10.1111/0023-8333.00136), _Language Learning_ 50(3), 417–528.
4. [open-spaced-repetition/py-fsrs](https://github.com/open-spaced-repetition/py-fsrs), `fsrs/scheduler.py`.
5. [Pavlik, Cen & Koedinger 2009](https://doi.org/10.3233/978-1-60750-028-5-531), _AIED_.
6. [Settles & Meeder 2016](https://doi.org/10.18653/v1/P16-1174), _ACL_.
7. [Schmitt, Jiang & Grabe 2011](https://doi.org/10.1111/j.1540-4781.2011.01146.x), _The Modern Language Journal_ 95(1), 26–43.
8. [Ehara, Sato, Oiwa & Nakagawa 2018](https://doi.org/10.2197/ipsjjip.26.267), _Journal of Information Processing_ 26.
9. [Boone & De Wilde 2026](https://doi.org/10.1075/itl.25004.boo), _ITL – International Journal of Applied Linguistics_ 177(2), 234–262.
10. [Hashimoto & Egbert 2019](https://doi.org/10.1111/lang.12353), _Language Learning_ 69(4), 839–872.
11. [Laufer & Ravenhorst-Kalovski 2010](https://hdl.handle.net/10125/66648), _Reading in a Foreign Language_.
12. [Nation 2006](https://doi.org/10.3138/cmlr.63.1.59), _The Canadian Modern Language Review_ 63(1), 59–82.
13. [Pellicer-Sánchez & Schmitt 2010](https://doi.org/10.64152/10125/66652), _Reading in a Foreign Language_ 22.
14. [Nation 2014](https://files.eric.ed.gov/fulltext/EJ1044345.pdf), _Reading in a Foreign Language_.
15. [Yanagisawa, Webb & Uchihara 2020](https://doi.org/10.1017/S0272263119000688), _Studies in Second Language Acquisition_ 42(2), 411–438.
16. [Kim, Lee & Lee 2024](https://doi.org/10.1177/1362168820981394), _Language Teaching Research_ 28(1), 7–28.
17. [Levitt 1971](https://doi.org/10.1121/1.1912375), _The Journal of the Acoustical Society of America_ 49(2B), 467–477.
18. [Peters, Hulstijn, Sercu & Lutjeharms 2009](https://doi.org/10.1111/j.1467-9922.2009.00502.x), _Language Learning_ 59(1), 113–151.
19. [Hu & Nation 2000](https://hdl.handle.net/10125/66973), _Reading in a Foreign Language_ 13.
20. [Kremmel et al. 2023](https://doi.org/10.1111/lang.12622), _Language Learning_ 73.
21. [Kaernbach 1991](https://doi.org/10.3758/BF03214307), _Perception & Psychophysics_ 49(3), 227–229.
22. [Wilson et al. 2019](https://doi.org/10.1038/s41467-019-12552-4), _Nature Communications_.
23. [Pelánek et al. 2017](https://doi.org/10.1007/s11257-016-9185-7), _User Modeling and User-Adapted Interaction_ 27.
24. [Hulstijn, Hollander & Greidanus 1996](https://doi.org/10.2307/329439), _The Modern Language Journal_ 80.
25. [Prichard 2008](https://doi.org/10.64152/10125/66820), _Reading in a Foreign Language_ 20.
26. [Laufer 2020](https://doi.org/10.1002/tesq.3004), _TESOL Quarterly_ 54(4), 1076–1085.
27. [Kim & Webb 2022](https://doi.org/10.1111/lang.12479), _Language Learning_ 72(1), 269–319.
28. [Gierl, Bulut, Guo & Zhang 2017](https://doi.org/10.3102/0034654317726529), _Review of Educational Research_ 87(6), 1082–1116.
29. [Little, Bjork, Bjork & Angello 2012](https://doi.org/10.1177/0956797612443370), _Psychological Science_ 23(11), 1337–1344.
30. [Eglington & Pavlik 2020](https://doi.org/10.1038/s41539-020-00074-4), _npj Science of Learning_ 5.
31. [Pyc & Rawson 2009](https://doi.org/10.1016/j.jml.2009.01.004), _Journal of Memory and Language_ 60(4), 437–447.
32. [Cepeda et al. 2006](https://doi.org/10.1037/0033-2909.132.3.354), _Psychological Bulletin_ 132.
33. [Karpicke & Bauernschmidt 2011](https://doi.org/10.1037/a0023436), _Journal of Experimental Psychology: Learning, Memory, and Cognition_ 37.
34. [Latimier, Peyre & Ramus 2021](https://doi.org/10.1007/s10648-020-09572-8), _Educational Psychology Review_ 33(3), 959–987.
35. [Webb 2009](https://doi.org/10.3138/cmlr.65.3.441), _Canadian Modern Language Review_ 65.
36. [Pelánek 2016](https://doi.org/10.1016/j.compedu.2016.03.017), _Computers & Education_ 98.
37. [Pelánek 2017](https://doi.org/10.1007/s11257-017-9193-2), _User Modeling and User-Adapted Interaction_ 27.
38. [Khajah, Lindsey & Mozer 2016](https://doi.org/10.48550/arXiv.1604.02416), _Educational Data Mining 2016_.
39. [Liu et al. 2022](https://doi.org/10.48550/arXiv.2206.11460), pyKT, _NeurIPS Datasets and Benchmarks_.
40. [Gervet, Koedinger, Schneider & Mitchell 2020](https://doi.org/10.5281/zenodo.4143613), _Journal of Educational Data Mining_ 12.
41. [Nakata 2011](https://doi.org/10.1080/09588221.2010.520675), _Computer Assisted Language Learning_ 24(1), 17–38.
42. [Nakata 2017](https://doi.org/10.1017/S0272263116000280), _Studies in Second Language Acquisition_ 39(4), 653–679.
43. [Rodriguez 2005](https://doi.org/10.1111/j.1745-3992.2005.00006.x), _Educational Measurement: Issues and Practice_ 24(2), 3–13.
44. Bjork & Bjork 2011, in _Psychology and the Real World_, pp. 56–64, Worth.
45. [Chen, Miller & Ke 2026](https://doi.org/10.1017/s0142716426100691), _Applied Psycholinguistics_.
46. [Webb 2005](https://doi.org/10.1017/S0272263105050023), _Studies in Second Language Acquisition_ 27(1), 33–52.
47. [Radford et al. 2023](https://doi.org/10.48550/arXiv.2212.04356), _ICML_.
48. [Koenecke et al. 2024](https://doi.org/10.1145/3630106.3658996), _FAccT_.
49. [Rawson & Dunlosky 2011](https://doi.org/10.1037/a0023956), _Journal of Experimental Psychology: General_ 140(3), 283–302.
50. [Butler & Roediger 2008](https://doi.org/10.3758/MC.36.3.604), _Memory & Cognition_ 36(3), 604–616.
51. [Wisniewski, Zierer & Hattie 2020](https://doi.org/10.3389/fpsyg.2019.03087), _Frontiers in Psychology_ 10.
52. [Li 2010](https://doi.org/10.1111/j.1467-9922.2010.00561.x), _Language Learning_ 60(2), 309–365.
53. [Spada & Tomita 2010](https://doi.org/10.1111/j.1467-9922.2010.00562.x), _Language Learning_ 60(2), 263–308.
54. [Karpicke & Roediger 2008](https://doi.org/10.1126/science.1152408), _Science_ 319.
55. [Papoušek & Pelánek 2017](https://doi.org/10.1145/3099023.3099080), _UMAP Adjunct_.
56. [Settles et al. 2018](https://doi.org/10.18653/v1/W18-0506), _BEA workshop_.
57. [Joyce 2018](https://doi.org/10.1080/09571736.2015.1028088), _The Language Learning Journal_ 46(3), 217–227.
58. [Laufer & Shmueli 1997](https://doi.org/10.1177/003368829702800106), _RELC Journal_ 28(1), 89–108.
59. [Shintani, Li & Ellis 2013](https://doi.org/10.1111/lang.12001), _Language Learning_ 63(2), 296–329.
60. [Nation 2007](https://doi.org/10.2167/illt039.0), _Innovation in Language Learning and Teaching_ 1.
61. [Webb, Uchihara & Yanagisawa 2023](https://doi.org/10.1017/S0261444822000507), _Language Teaching_ 56.
62. [Bione & Cardoso 2020](https://hdl.handle.net/10125/44715), _Language Learning & Technology_ 24.
63. [Jiang, Rollinson, Plonsky, Gustafson & Pajak 2021](https://doi.org/10.1111/flan.12600), _Foreign Language Annals_ 54(4), 974–1002.
64. [Ye, Su & Cao 2022](https://doi.org/10.1145/3534678.3539081), _KDD '22_, pp. 4381–4390.
65. [open-spaced-repetition/srs-benchmark](https://github.com/open-spaced-repetition/srs-benchmark), commit 57c0b07.
