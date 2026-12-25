/** Settings → Cards and new words: its parts, for words in Vuurtoren or in Anki. */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { SectionHead, Skeleton } from "@app/ui";
import { useServices } from "../../services/context.js";
import { focusHeading } from "../../shell/focusHeading.js";
import { AnkiConnection } from "./AnkiSettings.js";
import { ConvertAnki } from "./ConvertAnki.js";
import { LanguageDecksSettings } from "./LanguageDecksSettings.js";
import { MergeWords } from "./MergeWords.js";
import { PracticeFeelSettings } from "./PracticeFeelSettings.js";
import { AnkiAdvanced } from "./cards/AnkiAdvanced.js";
import { CommonWords } from "./cards/CommonWords.js";
import { ExportPackage, ImportPackage } from "./cards/DeckFiles.js";
import { MoveToAnki } from "./cards/Move.js";
import { MoveFromAnki } from "./cards/MoveFromAnki.js";
import { DeckTable, ReverseCards, ReviewWeek, Tuning } from "./cards/Schedule.js";
import { CardsCount, DaysInARow, Study } from "./cards/Study.js";
import { Fold } from "./Fold.js";
import { useWordsPlace } from "./useWordsPlace.js";

export function CardsPage() {
  const place = useWordsPlace();
  // After a move the button that was pressed is gone, with its part of the page.
  const before = useRef(place);
  useEffect(() => {
    if (before.current && before.current !== place && document.activeElement === document.body)
      focusHeading();
    before.current = place;
  }, [place]);
  return (
    <div className="stack settings-stack">
      {place === "anki" ? (
        <div className="anki-top">
          <AnkiConnection />
          <AnkiAdvanced />
        </div>
      ) : null}
      <LanguageDecksSettings
        cards={{
          vuurtoren: { head: <CardsCount />, rows: <Study />, rest: <CardsHere /> },
          anki: { rows: <DaysInARow />, rest: <CardsInAnki /> },
        }}
      />
      {/* It stands under all of the page: unseen until what is above it has its room. */}
      <div style={place ? undefined : { visibility: "hidden" }}>
        <PracticeFeelSettings />
      </div>
    </div>
  );
}

function CardsInAnki() {
  return (
    <>
      <MoveFromAnki />
      <div className="k-list part-rows">
        <ImportPackage moves row />
      </div>
    </>
  );
}

function CardsHere() {
  const services = useServices();
  const decks = useQuery({ queryKey: ["review", "decks"], queryFn: () => services.nativeDecks() });
  return (
    <>
      <Fold id="schedule" label="How your cards are scheduled">
        {decks.data ? (
          decks.data.length ? (
            <>
              <DeckTable decks={decks.data} />
              <ReviewWeek />
              <ReverseCards />
            </>
          ) : null
        ) : (
          <Skeleton style={{ height: 80 }} />
        )}
        <Tuning />
      </Fold>
      <section aria-labelledby="live-h">
        <SectionHead id="live-h" title="Where your cards live" />
        <p className="part-say">
          You study your cards in Vuurtoren. You can export them as a deck file for Anki.
        </p>
        <div className="k-list part-rows">
          <CommonWords />
          <ImportPackage row />
          <ConvertAnki />
          <MergeWords />
          {decks.data?.length ? <ExportPackage decks={decks.data.map((d) => d.name)} /> : null}
          {decks.data?.length ? <MoveToAnki /> : null}
        </div>
      </section>
    </>
  );
}
