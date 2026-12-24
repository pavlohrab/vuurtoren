/** Settings → Cards and new words: its parts, for words in Vuurtoren or in Anki. */
import { useQuery } from "@tanstack/react-query";
import { Skeleton, useNativeMode } from "@app/ui";
import { useServices } from "../../services/context.js";
import { AnkiConnection } from "./AnkiSettings.js";
import { ConvertAnki } from "./ConvertAnki.js";
import { LanguageDecksSettings } from "./LanguageDecksSettings.js";
import { MergeWords } from "./MergeWords.js";
import { PracticeFeelSettings } from "./PracticeFeelSettings.js";
import { CommonWords } from "./cards/CommonWords.js";
import { ExportPackage, ImportPackage } from "./cards/DeckFiles.js";
import { MoveToAnki } from "./cards/Move.js";
import { MoveFromAnki } from "./cards/MoveFromAnki.js";
import { DeckTable, ReverseCards, ReviewWeek, Tuning } from "./cards/Schedule.js";
import { Study } from "./cards/Study.js";

export function CardsPage() {
  const native = useNativeMode();
  return (
    <div className="stack settings-stack">
      {native ? null : <AnkiConnection />}
      <LanguageDecksSettings cards={{ vuurtoren: <CardsHere />, anki: <CardsInAnki /> }} />
      <PracticeFeelSettings />
    </div>
  );
}

function CardsInAnki() {
  return (
    <>
      <MoveFromAnki />
      <ImportPackage moves />
    </>
  );
}

function CardsHere() {
  const services = useServices();
  const decks = useQuery({ queryKey: ["review", "decks"], queryFn: () => services.nativeDecks() });
  return (
    <>
      <section className="stack" aria-labelledby="cards-h">
        <h3 className="settings-h3" id="cards-h">
          Your cards
        </h3>
        {decks.data ? (
          decks.data.length ? (
            <DeckTable decks={decks.data} />
          ) : (
            <p style={{ margin: 0 }}>No cards yet. Add words while you read, or import a deck.</p>
          )
        ) : (
          <Skeleton style={{ height: 80 }} />
        )}
      </section>
      <ConvertAnki />
      <CommonWords />
      <ImportPackage />
      <MergeWords />
      {decks.data?.length ? <ExportPackage decks={decks.data.map((d) => d.name)} /> : null}
      <Study />
      {decks.data?.length ? (
        <>
          <ReverseCards />
          <ReviewWeek />
        </>
      ) : null}
      <Tuning />
      {decks.data?.length ? <MoveToAnki /> : null}
    </>
  );
}
