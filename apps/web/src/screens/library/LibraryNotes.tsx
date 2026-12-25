// Under Library's head: one card (the update or support) and the note to connect Anki. On a computer
// the update stands there too, and the others are in Your texts.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useState } from "react";
import { ComputerFrameContext, NoticeLine } from "@app/ui";
import { readSupport, shouldAsk } from "../../support.js";
import { availableUpdate, checksForUpdates, storedUpdate } from "../../updates.js";
import { closeUpdate, noteToShow, updateClosedNow } from "./noteToShow.js";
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

export function LibraryNotes({
  needsAnki = false,
  only,
}: {
  needsAnki?: boolean;
  /** One part of them, where the page has two places for them. */
  only?: "update" | "others" | undefined;
}) {
  const desk = useContext(ComputerFrameContext);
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

  /** The answered card is gone at once. The focus goes to the title over it: the page's, or on a
   *  computer that of Your texts. That one can be out of sight: the page does not scroll there. */
  const leave = () => {
    setAnswered(true);
    const title = document.querySelector<HTMLElement>(
      desk && only === "others" ? "#lib-own-h" : ".library h1",
    );
    if (title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: desk });
    }
  };

  return (
    <>
      {note === "update" && update && only !== "others" ? (
        <UpdateCard
          update={update}
          onDone={() => {
            closeUpdate();
            leave();
          }}
        />
      ) : null}
      {note === "support" && only !== "update" ? <SupportCard onDone={leave} /> : null}

      {needsAnki ? <AnkiLine /> : null}
    </>
  );
}
