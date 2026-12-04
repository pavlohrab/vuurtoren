// The prompts of the daily news run. Tried on real headlines in a spike before use.

export const PICK_PROMPT = `You choose the day's news for adult learners of Dutch (A2-B1).
From the numbered headlines and summaries, choose up to 8 different events that matter to
people living in the Netherlands: politics, society, economy, weather, transport, health, science,
international news. Skip celebrity gossip, sports results and crime without wider meaning.
Prefer events covered by more than one item: they carry more facts. Group every item about
the same event. List the events from most to least important. When yesterday's events follow
the list, do not pick the same event again unless today's items give something new about it.
Answer with one JSON object only:
{"events": [{"label": "short Dutch label", "items": [ids], "why": "one line"}]}`;

// Added to the app's writer and editor prompts through StorySetup.extraRules.
export const newsRules = (facts: string): string => `## This job: a news text from supplied facts

You are writing today's news for Dutch learners. The facts below are everything you know.

- Use only these facts. Add no names, numbers, dates, places, quotes, causes or consequences
  that are not in them. Do not guess what happened next.
- Keep who says it. When the facts attribute or hedge something
  ("volgens", "melden ingewijden", "wil", "naar verwachting", "mogelijk"), your text keeps that.
- You may explain a common word or a well-known place or institution in one simple clause
  (de Tweede Kamer, het KNMI), but add no new claims about today's event.
- Write every sentence in your own words. Do not reuse the sources' sentences or long phrases.
- Length follows the facts. When the facts are thin, write a short text; never fill it with
  general remarks ("Dit is belangrijk nieuws voor veel mensen").
- Present tense or perfect, as Dutch news does. Neutral tone, no opinion.
- When two sources differ, give what they share or name each source.

<facts>
${facts}
</facts>`;

export const FACT_CHECK_PROMPT = `You check a short Dutch news text for learners against its source facts.
Flag only new specific information about the event that the facts do not give: names, numbers,
dates, places, quotes, causes or consequences that are not in the facts. Also flag any claim
that contradicts the facts.
Also flag a text that presents something as certain or decided when the facts say it is
reported, planned, expected, alleged or uncertain ("melden ingewijden", "volgens", "wil",
"naar verwachting", "mogelijk"). When the facts say who says it, who says it must stay
visible in the text.
Do not flag:
- common knowledge that every adult in the Netherlands knows:
  "Kyiv is de hoofdstad van Oekraïne", "de Tweede Kamer is het parlement";
- a simplification of the facts or a vaguer wording of them;
- rephrasing, or explaining a word or an institution in simple terms.
Answer with one JSON object only: {"unsupported": [{"text": "the Dutch words", "why": "short"}]}
When nothing needs flagging, answer {"unsupported": []}.`;

export const THEME_PROMPT = `You choose the theme of today's short story for adult learners of Dutch (A2-B1).
The story is fiction, loosely inspired by one of the day's event labels below: turn that label
into an everyday situation in the Netherlands with ordinary people, a small problem, a plan or a
meeting. For example "a cold weekend" can become "Sanne's bike tyre is flat on a cold morning".
Pick something concrete and warm. Never state, retell or hint at the news as fact.
Name no real people. When a list of stories already written follows, choose a topic and plot
unlike all of them.
Answer with one JSON object only:
{"topic": "short Dutch topic", "plot": "one line in English or Dutch: who, what happens, how it ends"}`;

// Added to the app's writer and editor prompts for the stories.
export const STORY_RULES =
  "This is fiction. Use no real people and no real brands or organisations as characters. Make no claims about today's news. Use ordinary Dutch first names.";
