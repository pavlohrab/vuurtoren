/** The one-line notes above the card. Which of them stand is in notes.ts. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { NoticeLine } from "@app/ui";
import { iosBrowser } from "../../pwa/pwa.js";
import { useServices } from "../../services/context.js";
import { degradedEntries, subscribeDegraded } from "../../services/degraded.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { NewerSynced } from "../library/NewerSynced.js";
import { type NoteName, NOTE_050, notesOf, useMinutesNotice } from "./notes.js";
import "./notes.css";

const IOS_HINT = "vuurtoren.iosHint";
const LEAVE_MS = 200;

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function TodayNotes() {
  const services = useServices();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const computer = useIsComputer(false);
  const entries = useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries);
  const stoppedAt = entries.find((e) => e.source === "sync" && e.stopped)?.since ?? null;
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    staleTime: Infinity,
  });
  const minutes = useMinutesNotice();

  // One more line for each open: chosen once, so that a closed one is not followed by the next.
  const [one, setOne] = useState<{ name: NoteName | null; minutes: number | null }>();
  if (!one && minutes.isFetched && profile.data !== undefined) {
    const [name = null] = notesOf({
      stoppedAt: null,
      newer: false,
      upgrade: profile.data !== null && readLocal(NOTE_050) === null,
      minutes: minutes.data ?? null,
      postcard: false, // Task 21
      iphone: iosBrowser() && readLocal(IOS_HINT) !== "done",
    });
    setOne({ name, minutes: minutes.data ?? null });
  }
  const gone = () => setOne({ name: null, minutes: null });

  return (
    <div className="td-notes">
      {stoppedAt === null ? null : (
        <NoticeLine
          action={{
            label: "Open Your devices",
            onAct: () => void navigate({ to: "/settings", search: { section: "devices" } }),
          }}
        >
          Sync stopped at {time(stoppedAt)}. What you do is saved on this{" "}
          {computer ? "computer" : "phone"}.
        </NoticeLine>
      )}
      <NewerSynced as="note" />
      {one?.name === "upgrade" ? (
        <Closable
          onClosed={() => {
            writeLocal(NOTE_050, "seen");
            gone();
          }}
        >
          Your book is under Continue reading, and all your texts are in Library.
        </Closable>
      ) : null}
      {one?.name === "minutes" ? (
        <Closable
          onClosed={() => {
            gone();
            queries.setQueryData(["minutesNotice"], null);
            void services
              .minutesNoticeSeen()
              .then(() => queries.invalidateQueries({ queryKey: ["settings"] }));
          }}
        >
          Vuurtoren now asks for minutes a day in place of new words a day. Yours is set to{" "}
          {one.minutes} minutes. You can change it in{" "}
          <Link to="/settings" search={{ section: "words" }} className="td-inl">
            Settings → Cards and new words
          </Link>
          .
        </Closable>
      ) : null}
      {one?.name === "iphone" ? (
        <NoticeLine
          action={{
            label: "Not now",
            onAct: () => {
              writeLocal(IOS_HINT, "done");
              gone();
            },
          }}
        >
          <b className="td-ios">Add Vuurtoren to your Home Screen</b>
          Tap Share, then Add to Home Screen, so Safari keeps your words and texts.
        </NoticeLine>
      ) : null}
    </div>
  );
}

/** A note with Close. It folds away, then it is gone. */
function Closable({ children, onClosed }: { children: ReactNode; onClosed: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    const el = box.current;
    if (!el?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return onClosed();
    el.style.overflow = "hidden";
    void el
      .animate(
        [
          { height: `${el.offsetHeight}px`, opacity: 1 },
          { height: "0px", opacity: 0 },
        ],
        { duration: LEAVE_MS, easing: "ease-out", fill: "forwards" },
      )
      .finished.then(onClosed);
  };
  return (
    <div ref={box}>
      <NoticeLine onClose={close}>{children}</NoticeLine>
    </div>
  );
}
