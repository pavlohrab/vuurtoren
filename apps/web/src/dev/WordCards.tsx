/** The word card in the element gallery: the sheet over a text, its states, and the column. */
import { Volume2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  type CardTab,
  WordCard,
  WordCardFooter,
  WordCardSentence,
  WordCardSheet,
  wordCardState,
} from "@app/ui";
import type { InspectorEntry } from "@app/core";

interface Sample {
  lemma: string;
  article?: string;
  form: ReactNode;
  meaning: string;
  before: string;
  said: string;
  after: string;
  english: string;
  known?: boolean;
}
const nl = (word: string) => (
  <span lang="nl" style={{ fontFamily: "var(--font-reading)", fontStyle: "italic" }}>
    {word}
  </span>
);
/** The words of the text, by the form that is tapped. */
const WORDS: Record<string, Sample> = {
  woont: {
    lemma: "wonen",
    form: (
      <>
        {nl("woont")} (present, {nl("ze")}), verb
      </>
    ),
    meaning: "to live, to reside",
    before: "Ze ",
    said: "woont",
    after: " in Utrecht, een mooie stad met veel grachten.",
    english: "She lives in Utrecht, a beautiful city with many canals.",
  },
  afspraak: {
    lemma: "afspraak",
    article: "de",
    form: "noun",
    meaning: "appointment",
    before: "Ik heb morgen een ",
    said: "afspraak",
    after: " bij de dokter.",
    english: "I have an appointment at the doctor's tomorrow.",
    known: true,
  },
  // 34 letters.
  arbeidsongeschiktheidsverzekeraars: {
    lemma: "arbeidsongeschiktheidsverzekeraars",
    form: "noun, plural",
    meaning:
      "companies that sell disability insurance, for people who cannot work because of an illness",
    before: "Zelfstandigen vergelijken vaak ",
    said: "arbeidsongeschiktheidsverzekeraars",
    after:
      " voordat ze er een kiezen, want de prijzen en de voorwaarden zijn bij elke maatschappij weer anders.",
    english: "Self-employed people often compare disability insurers before they choose one.",
  },
};
const entryOf = (said: string): InspectorEntry => {
  const s = WORDS[said]!;
  return {
    textId: "gallery",
    tokenIndex: 1,
    surface: said,
    lemma: s.lemma,
    key: s.lemma,
    ...(s.article ? { article: s.article } : {}),
    label: s.known ? "learning" : "new",
    state: s.known ? "learning" : "unknown",
    pKnown: 0.1,
    pos: "NOUN",
    glosses: [s.meaning],
    decks: [],
    inAnki: false,
    anki: {
      status: s.known ? "review" : "absent",
      noteIds: s.known ? [1] : [],
      cardIds: s.known ? [1] : [],
      prioritized: false,
      markedKnown: false,
      overridden: false,
      ...(s.known ? { detail: "In review · due in 6 days" } : {}),
    },
    sentence: `${s.before}${s.said}${s.after}`,
    sentenceHighlight: [s.before.length, s.before.length + s.said.length],
  };
};
const ENTRIES = Object.fromEntries(Object.keys(WORDS).map((w) => [w, entryOf(w)]));

const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
const rows = (name: string) => (
  <ul className="k-list" style={{ marginTop: 16 }}>
    {twenty.map((n) => (
      <li key={n} className="k-row">
        {name} {n}
      </li>
    ))}
  </ul>
);

type Load = "here" | "loading" | "failed";
function useCard(first: string) {
  const [said, setSaid] = useState(first);
  const [tab, setTab] = useState<CardTab>("word");
  const [load, setLoad] = useState<Load>("here");
  const entry = load === "here" ? ENTRIES[said]! : null;
  const { meaning, form, english } = WORDS[said]!;
  return {
    show(word: string, how: Load = "here") {
      setSaid(word);
      setTab("word");
      setLoad(how);
    },
    props: {
      entry,
      entryFor: entry ? said : null,
      wordId: said,
      said,
      failed: load === "failed",
      tab,
      onTab: setTab,
      play: (
        <Button
          variant="ghost"
          icon
          className="play-btn"
          aria-label="Play"
          style={{ color: "var(--ink)" }}
        >
          <Volume2 size={18} />
        </Button>
      ),
      peek: (
        <>
          <p style={{ margin: "4px 0 0", color: "var(--ink-muted)", fontSize: 13 }}>{form}</p>
          <p style={{ margin: "14px 0 0", fontSize: 17, lineHeight: 1.35 }}>{meaning}</p>
          {entry ? (
            <WordCardSentence
              sentence={entry.sentence}
              highlight={entry.sentenceHighlight}
              english={english}
              onOpen={() => setTab("sentence")}
            />
          ) : null}
        </>
      ),
      word: rows("Form"),
      sentence: rows("Part"),
      yours: rows("Review"),
      footer: (
        <WordCardFooter
          state={wordCardState({
            entry,
            error: load === "failed" ? new Error("Failed to fetch") : null,
            native: true,
            busy: false,
            canUndo: null,
            meaning,
            deck: "Core 2k",
          })}
          stateKey={said}
          onAct={(act) => {
            if (act === "retry") setLoad("here");
          }}
        />
      ),
    },
  };
}

function CardOverText() {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(false);
  const card = useCard("woont");
  const show = (word: string, how?: Load, back = false) => {
    card.show(word, how);
    setFrom(back);
    setOpen(true);
  };
  return (
    <>
      <p data-card-text style={{ margin: 0, fontFamily: "var(--font-reading)", fontSize: 19 }}>
        {Object.keys(WORDS).map((w) => (
          <button
            key={w}
            type="button"
            lang="nl"
            className="k-btn k-btn--ghost"
            style={{ maxWidth: "100%", overflowWrap: "anywhere" }}
            onClick={() => show(w)}
          >
            {w}
          </button>
        ))}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        <Button onClick={() => show("woont", "loading")}>A word that loads</Button>
        <Button onClick={() => show("woont", "failed")}>A word that did not load</Button>
        <Button onClick={() => show("afspraak", "here", true)}>From another word</Button>
      </div>
      <WordCardSheet open={open} onOpenChange={setOpen}>
        {(size) => (
          <WordCard
            as="sheet"
            atPeek={size === "peek"}
            onClose={() => setOpen(false)}
            {...(from ? { back: { label: "afspreken", onBack: () => show("woont") } } : {})}
            {...card.props}
          />
        )}
      </WordCardSheet>
    </>
  );
}

function CardColumn() {
  const card = useCard("afspraak");
  return (
    <div data-card-column style={{ maxWidth: 372, height: 560 }}>
      <WordCard as="region" {...card.props} />
    </div>
  );
}

export function WordCards() {
  return (
    <section className="k-section" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 className="k-section-title">Word card</h2>
      <CardOverText />
      <p className="k-hint">In a column on a computer</p>
      <CardColumn />
    </section>
  );
}
