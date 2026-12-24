/**
 * The word card's Your card tab: facts only. Recall and decks, the step in Practice, the latest
 * reviews and the next one. A word with nothing to show says why in one sentence.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type InspectorEntry, type InspectorReview, STAGE_NAMES } from "@app/core";
import { deckName, WordStateChip } from "@app/ui";
import { plural, shortDay } from "../../format.js";
import { useServices } from "../../services/context.js";
import { nextIn } from "../words/wordsList.js";
import "./wordcard.css";

const ANSWER = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" } as const;
const NEXT = ["", "put it in a sentence.", "write it yourself.", "use it in your own sentence."];
const DAY_MS = 86_400_000;
const UNITS: Record<string, [string, string]> = {
  m: ["min", "min"],
  h: ["hour", "hours"],
  d: ["day", "days"],
  mo: ["month", "months"],
  y: ["year", "years"],
};

/** "6d" as "6 days". */
function inWords(interval: string): string {
  const [, n, unit] = /^([\d.]+)\s?(mo|m|h|d|y)$/.exec(interval) ?? [];
  const name = unit ? UNITS[unit] : undefined;
  return name ? `${n} ${name[Number(n) === 1 ? 0 : 1]}` : interval;
}

/** "Remembered 72% of the time, in your decks: Core 2k", with what there is of it. */
function recallLine(entry: InspectorEntry): string | null {
  const recall =
    entry.state === "learning" ? `Remembered ${Math.round(entry.pKnown * 100)}% of the time` : null;
  const decks = entry.decks.length ? entry.decks.map(deckName).join(", ") : null;
  if (recall) return decks ? `${recall}, in your decks: ${decks}` : recall;
  return decks ? `In your decks: ${decks}` : null;
}

/** The one sentence for a word with no reviews, or null when there are facts to show. */
function oneSentence(entry: InspectorEntry): { before: string; after: string } | null {
  const { anki, state } = entry;
  if (state === "ignored") return { before: "Ignored words have no reviews.", after: "" };
  if (anki.reviews?.length || entry.studiedMeanings?.length) return null;
  // Another meaning of the word has the card, and this one has none.
  if (
    entry.meaning &&
    anki.status === "absent" &&
    state !== "known" &&
    state !== "learning" &&
    entry.senseCards?.some((c) => c.key !== entry.key && c.anki.noteIds.length > 0)
  )
    return {
      before: "You have a card for ",
      after: " with another meaning. This meaning has no reviews yet.",
    };
  // "Learn it again" is on the foot only for your own cards, a word you marked.
  if (state === "known" && anki.native && (anki.markedKnown || anki.overridden || anki.knownByYou))
    return {
      before: "You marked ",
      after: " as known. Press Learn it again to practice it again.",
    };
  // A card that is only new is in the words already: its deck says so.
  return anki.status === "absent" && state !== "known" && state !== "learning"
    ? { before: "Your recall and reviews show here once you learn ", after: "." }
    : null;
}

export function YourCardTab({ entry }: { entry: InspectorEntry }) {
  const one = oneSentence(entry);
  if (one)
    return (
      <div className="wc-yours">
        <p className="wc-one">
          {one.before}
          {one.after ? (
            <>
              <span lang="nl">{entry.lemma}</span>
              {one.after}
            </>
          ) : null}
        </p>
        <CardTexts entry={entry} />
      </div>
    );
  const recall = recallLine(entry);
  // Newest first.
  const reviews = (entry.anki.reviews ?? []).slice(0, 10);
  // Nothing to show and no Anki to ask: the reason, as on the foot.
  const away =
    entry.anki.status === "unavailable" &&
    !recall &&
    !reviews.length &&
    !entry.studiedMeanings?.length;
  return (
    <div className="wc-yours">
      {recall ? (
        <p className="wc-one" title={entry.decks.join(", ") || undefined}>
          {recall}
        </p>
      ) : null}
      {away ? <p className="wc-one">{entry.anki.detail}</p> : null}
      <CardTexts entry={entry} />
      {entry.studiedMeanings?.length ? (
        <ul className="wc-meanings" aria-label={`Meanings of ${entry.lemma} you study`}>
          {entry.studiedMeanings.map((m) => (
            <li key={m.key}>
              <span>{m.gloss}</span>
              <WordStateChip state={m.state} />
            </li>
          ))}
        </ul>
      ) : null}
      <InPractice wordKey={entry.key} />
      {reviews.length ? (
        <section className="wc-section">
          <h3>Your reviews</h3>
          <ul className="wc-reviews">
            {reviews.map((r) => (
              <li key={`${r.at}-${r.rating}`}>
                <span>{shortDay(r.at)}</span>
                <span data-rating={r.rating}>{ANSWER[r.rating]}</span>
                <span>{inWords(r.interval)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <NextReview entry={entry} reviews={reviews} />
    </div>
  );
}

/** What the learner's cards said beside our meaning and sentence: their words, as text. */
function CardTexts({ entry }: { entry: InspectorEntry }) {
  return entry.anki.further?.texts.map((t) => (
    <p key={t} className="wc-after" dir="auto">
      {t}
    </p>
  ));
}

/** The step the word counts at, the one Progress and the words goal use. */
function InPractice({ wordKey }: { wordKey: string }) {
  const services = useServices();
  const rung = useQuery({
    queryKey: ["practice", "rung", wordKey],
    queryFn: () => services.creditRung(wordKey),
    staleTime: 60_000,
  });
  // How many steps there are (Use needs an AI), and whether the word was used right.
  const ladder = useQuery({
    queryKey: ["practice", "ladder", wordKey],
    queryFn: () => services.practiceLadder(wordKey),
    staleTime: 60_000,
  });
  const at = rung.data ?? 0;
  if (!at || !ladder.data) return null;
  const { stages, stage = 0 } = ladder.data;
  // The credited step ends at Write, so Use comes from the ladder, as Progress counts it.
  const done = (i: number) => (i === 3 ? stage >= 4 : i < at);
  const next = [0, 1, 2, 3].slice(0, stages).find((i) => !done(i));
  return (
    <section className="wc-section">
      <h3>In practice</h3>
      <ul className="wc-ladder">
        {STAGE_NAMES.slice(0, stages).map((name, i) => (
          <li key={name} {...(done(i) ? { "data-on": "" } : {})}>
            <span>{name}</span>
            {done(i) ? <span className="k-sr">, done</span> : null}
          </li>
        ))}
      </ul>
      {next !== undefined ? <p className="wc-after">Next you {NEXT[next]}</p> : null}
    </section>
  );
}

function NextReview({ entry, reviews }: { entry: InspectorEntry; reviews: InspectorReview[] }) {
  const services = useServices();
  const [now] = useState(() => Date.now());
  const next = useQuery({
    queryKey: ["words", "next-reviews"],
    queryFn: () => services.nextReviews(),
    enabled: !!entry.anki.native,
    staleTime: 30_000,
  });
  const due = next.data?.[entry.key];
  const first = entry.anki.since ?? reviews.at(-1)?.at;
  const days =
    first && entry.state === "learning" ? Math.max(1, Math.round((now - first) / DAY_MS)) : null;
  const line = [
    due !== undefined ? `Next review ${nextIn(due)}.` : null,
    days ? `Learning for ${plural(days, "day")}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return line ? <p className="wc-after">{line}</p> : null;
}
