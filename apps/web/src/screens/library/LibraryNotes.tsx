// Under Library's head: one card (the update or support) and the note to connect Anki.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { NoticeLine } from "@app/ui";
import { leaveThen } from "../../shell/listMotion.js";
import { readSupport, shouldAsk } from "../../support.js";
import { availableUpdate, checksForUpdates, storedUpdate } from "../../updates.js";
import { closeUpdate, noteToShow, updateClosedNow } from "./libraryNotes.js";
import { SupportCard } from "./SupportCard.js";
import { UpdateCard } from "./UpdateCard.js";

export function AnkiLine() {
  const navigate = useNavigate();
  return (
    <NoticeLine
      action={{
        label: "Connect Anki",
        onAct: () => void navigate({ to: "/settings", search: { section: "words" } }),
      }}
    >
      Connect Anki so Vuurtoren can adapt the text translations to your level.
    </NoticeLine>
  );
}

export function LibraryNotes({ needsAnki }: { needsAnki: boolean }) {
  const check = checksForUpdates();
  // Asks GitHub for the next visit. What shows now is the last answer, read before the first
  // paint: a card that came later would push the page down.
  useQuery({
    queryKey: ["app-update"],
    queryFn: () => availableUpdate(),
    enabled: check,
    staleTime: Infinity,
  });
  const [update] = useState(() => (check ? storedUpdate() : null));
  const [support] = useState(() => shouldAsk(readSupport()));
  const [answered, setAnswered] = useState(false);
  const note = answered
    ? null
    : noteToShow({ update: !!update, support, updateClosedNow: updateClosedNow() });

  /** The answered card fades and the page closes up. The focus goes to the page's title. */
  const leave = (card: Element | null) =>
    void leaveThen(card ? [card] : [], () => {
      setAnswered(true);
      const title = document.querySelector<HTMLElement>(".library h1");
      if (title) {
        title.tabIndex = -1;
        title.focus();
      }
    });

  return (
    <>
      {note === "update" && update ? (
        <UpdateCard
          update={update}
          onDone={(card) => {
            closeUpdate();
            leave(card);
          }}
        />
      ) : null}
      {note === "support" ? <SupportCard onDone={leave} /> : null}

      {needsAnki ? <AnkiLine /> : null}
    </>
  );
}
