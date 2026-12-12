# Content

The starter pack that ships with Vuurtoren: the words and the stories a new learner starts with.

```
content/
  starter/
    nl-5000.json   about 5000 of the most common Dutch words, with meanings and example sentences
    nl-5000-revisions.json   words whose card changed after they shipped, with the old text
    *.tsv          the review of the meanings and sentences of 3 December 2026
    README.md      the format and the sources
  stories/
    A1/ A2/ B1/ B2/   one story per file
    stories.json   all stories in one bundle, as the app loads them
    covers/        the story covers and credits.json, where each one comes from
    README.md      the levels
  LICENSE          CC BY-SA 4.0
```

Everything here is CC BY-SA 4.0, because the dictionary and sentence sources it is built from
are. How to change or rebuild it: [For developers](../docs/dev/README.md).
