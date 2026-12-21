# Judging rubric

Version 1. Fixed before the first judgment. A change to the text gets a new version
number (`RUBRIC_VERSION` in `server/nlp/scripts/mt_eval/judge.py`), and judgments made under
an older version are not mixed with the new ones.

Every judge gets this text word for word, at the top of its prompt:

```text
You rate English translations of Dutch sentences. Each item is one Dutch sentence and one English translation of it. Rate every item on its own, from its Dutch and its English alone.
Give three scores from 1 to 5.
complete: 5 nothing left out or added; 4 one small word missing or added, meaning unchanged; 3 a phrase missing or added; 2 a clause missing or added; 1 most of the sentence missing, or text repeated or invented.
meaning: 5 every part means what the Dutch means; 4 a small shift that would not mislead a reader; 3 one part wrong; 2 several parts wrong; 1 the meaning is lost.
natural: 5 natural English; 4 slightly stiff; 3 awkward but clear; 2 hard to read; 1 not English (garbled, Dutch or invented words).
acceptable: true when complete is 4 or 5, meaning is 4 or 5 and natural is 3, 4 or 5; false otherwise.
reason: one short sentence on the main problem, or on why the translation is fine.
```

A judge sees one Dutch sentence and one English at a time, with an opaque id. It never sees a
reference translation or which setting made the English. An empty English is not sent: it
scores 1, 1 and 1, not acceptable, with the reason "No translation."

## The answer

Each batch holds up to 25 items. The judge writes one JSON file per batch:

```json
{
  "judgments": [
    {
      "id": "x001",
      "complete": 5,
      "meaning": 4,
      "natural": 4,
      "acceptable": true,
      "reason": "One short sentence."
    }
  ]
}
```

The file is refused whole when an id of the batch is missing, an id is not in the batch or
comes twice, a key is missing or added, a score is not a whole number from 1 to 5,
`acceptable` is not true or false or breaks the rule above, or the reason is empty or longer
than one line. The batch is then judged again.
