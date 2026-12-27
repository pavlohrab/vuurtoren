/** The one-line notes above the card. Which of them stand is in notes.ts. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { MOTION, NoticeLine, flipFrom } from "@app/ui";
import { moving, useFeel } from "../../practice/feel.js";
import { iosBrowser } from "../../pwa/pwa.js";
import { useServices } from "../../services/context.js";
import { degradedEntries, subscribeDegraded } from "../../services/degraded.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { NewerSynced } from "../library/NewerSynced.js";
import { type NoteName, NOTE_050, notesOf, useMinutesNotice } from "./notes.js";
import { Postcard } from "./Postcard.js";
import {
  type LastWeek,
  isFirstTime,
  postcardClosed,
  postcardShown,
  type useWeekPostcard,
} from "./usePostcard.js";
import "./notes.css";

const IOS_HINT = "vuurtoren.iosHint";

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

const useStoppedAt = () =>
  useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries).find(
    (e) => e.source === "sync" && e.stopped,
  )?.since ?? null;

const useNewer = () => {
  const services = useServices();
  return !!useQuery({ queryKey: ["sync", "newer"], queryFn: () => services.newerSynced() }).data;
};

interface Late {
  stopped: boolean;
  newer: boolean;
}

/** The lines that came after the card stood. They go under it, so that its button stays. */
export function useLateNotes(stands: boolean): Late {
  const stopped = useStoppedAt() !== null;
  const newer = useNewer();
  const [first, setFirst] = useState<Late>();
  if (stands && !first) setFirst({ stopped, newer });
  return { stopped: !!first && !first.stopped, newer: !!first && !first.newer };
}

export function LateNotes({ late }: { late: Late }) {
  const stopped = useStoppedAt() !== null;
  const newer = useNewer();
  if (!(late.stopped && stopped) && !(late.newer && newer)) return null;
  return (
    <div className="td-notes">
      {late.stopped ? <SyncStopped /> : null}
      {late.newer ? <NewerSynced as="note" /> : null}
    </div>
  );
}

function SyncStopped() {
  const navigate = useNavigate();
  const computer = useIsComputer(false);
  const stoppedAt = useStoppedAt();
  return stoppedAt === null ? null : (
    <NoticeLine
      action={{
        label: "Open Your devices",
        onAct: () => void navigate({ to: "/settings", search: { section: "devices" } }),
      }}
    >
      Sync stopped at {time(stoppedAt)}. What you do is saved on this{" "}
      {computer ? "computer" : "phone"}.
    </NoticeLine>
  );
}

/** A line at the top. When it goes by itself its place stays, so that nothing moves up. */
function Keeps({ on, children }: { on: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState<number>();
  useLayoutEffect(() => {
    if (on && box.current) setTall(box.current.offsetHeight);
  }, [on, children]);
  if (on)
    return (
      <div ref={box} className="td-keeps">
        {children}
      </div>
    );
  return tall === undefined ? null : <div className="td-held" style={{ height: tall }} />;
}

/** The one more line of this open, or the postcard, and what closes it. */
export function useOneNote(postcard: ReturnType<typeof useWeekPostcard>, desk: boolean) {
  const services = useServices();
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    staleTime: Infinity,
  });
  const minutes = useMinutesNotice();

  // One more line for each open: chosen once, so that a closed one is not followed by the next.
  const [one, setOne] = useState<{
    week: string;
    name: NoteName | null;
    minutes: number | null;
    lastWeek?: LastWeek | null;
  }>();
  const chosen = one?.week === postcard.week;
  if (!chosen && minutes.isFetched && postcard.known && profile.data !== undefined) {
    const [name = null] = notesOf({
      stoppedAt: null,
      newer: false,
      upgrade: profile.data !== null && readLocal(NOTE_050) === null,
      minutes: minutes.data ?? null,
      postcard: postcard.lastWeek !== null,
      iphone: iosBrowser() && readLocal(IOS_HINT) !== "done",
    });
    const { week } = postcard;
    setOne({ week, name, minutes: minutes.data ?? null, lastWeek: postcard.lastWeek });
  }
  // The note that was closed had the focus: it goes to the page's title, not to nowhere. On a
  // computer the postcard stands lower on the page, which then does not scroll up.
  const gone = () => {
    setOne({ week: postcard.week, name: null, minutes: null });
    document
      .querySelector<HTMLElement>(".td-page .k-pagehead-title")
      ?.focus({ preventScroll: desk });
  };
  return { one, gone, week: postcard.week };
}

type OneNote = ReturnType<typeof useOneNote>;

/** The postcard of this open. On a phone it is over the lesson, on a computer under the line. */
export function WeekCard({ note: { one, gone, week } }: { note: OneNote }) {
  return one?.name === "postcard" && one.lastWeek ? (
    <LastWeekCard week={week} {...one.lastWeek} onClosed={gone} />
  ) : null;
}

/** How high the notes on a computer's sheet were at the last look: their room while they load. */
const ROOM_KEY = "vuurtoren.today.notesRoom";

export function TodayNotes({
  late,
  note,
  desk,
  stands,
}: {
  late: Late;
  note: OneNote;
  desk: boolean;
  /** The card under them stands, so all that comes in time is here. */
  stands: boolean;
}) {
  const services = useServices();
  const queries = useQueryClient();
  const stopped = useStoppedAt() !== null;
  const newer = useNewer();
  const { one, gone } = note;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (desk && stands) writeLocal(ROOM_KEY, String(box.current?.offsetHeight || "") || null);
  });
  const room = desk && !stands ? Number(readLocal(ROOM_KEY)) : 0;

  return (
    <div ref={box} className="td-notes" style={room > 0 ? { minHeight: room } : undefined}>
      {desk ? null : <WeekCard note={note} />}
      <Keeps on={!late.stopped && stopped}>
        <SyncStopped />
      </Keeps>
      <Keeps on={!late.newer && newer}>
        <NewerSynced as="note" />
      </Keeps>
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
        <IosHint
          onClosed={() => {
            writeLocal(IOS_HINT, "done");
            gone();
          }}
        />
      ) : null}
    </div>
  );
}

/** The parts of the page that move up when a note goes; some stand on the sheet. */
const PARTS =
  ".td-cols > div > *, .td-cols > div:last-child, :is(.k-psheet-next, .k-psheet-phone-on) > *, .td-page > .td-goals";

/**
 * A note that is closed fades where it was, and the page under it moves up, by transform and
 * opacity only. Returns the box of the note and what closes it.
 */
function useLeaving(onClosed: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const moves = moving(useFeel());
  const close = () => {
    const el = box.current;
    const page = el?.closest(".td-page");
    if (!el?.animate || !page || !moves) return onClosed();
    const places = [...page.querySelectorAll(PARTS)]
      .filter((part) => !part.contains(el))
      .map((part) => ({ part, was: part.getBoundingClientRect() }));
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    ghost.className = "td-leaves";
    // It has come in already, and its look goes by the page around it.
    ghost.firstElementChild?.removeAttribute("data-enters");
    Object.assign(ghost.style, {
      left: `${el.offsetLeft}px`,
      top: `${el.offsetTop}px`,
      width: `${el.offsetWidth}px`,
    });
    flushSync(onClosed);
    page.append(ghost);
    const all = [
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: MOTION.fast,
        easing: MOTION.easeOut,
        fill: "forwards",
      }),
      ...places.flatMap(({ part, was }) =>
        part.isConnected
          ? (flipFrom(part, was, { easing: MOTION.easeInOut, property: "translate" }) ?? [])
          : [],
      ),
    ];
    // A tap in between counts on what is under the finger.
    const listening = new AbortController();
    const end = () => {
      listening.abort();
      for (const a of all) a.finish();
      ghost.remove();
    };
    const on = (name: string, then: () => void) =>
      addEventListener(name, then, { capture: true, signal: listening.signal });
    on("keydown", end);
    // The page holds still under a press, or the button is gone before the finger is up. The
    // click comes right after it; a press that became a scroll has none.
    on("pointerdown", () => all.forEach((a) => a.pause()));
    on("pointerup", () => setTimeout(end, 50));
    for (const name of ["click", "pointercancel"]) on(name, end);
    void Promise.allSettled(all.map((a) => a.finished)).then(end);
  };
  return { box, close };
}

/** The postcard. */
function LastWeekCard({
  week,
  card,
  marks,
  onClosed,
}: LastWeek & { week: string; onClosed: () => void }) {
  const [enters] = useState(() => isFirstTime(week));
  useEffect(() => postcardShown(week), [week]);
  const { box, close } = useLeaving(onClosed);
  return (
    <div ref={box}>
      <Postcard
        card={card}
        marks={marks}
        enters={enters}
        onClose={() => {
          postcardClosed();
          close();
        }}
      />
    </div>
  );
}

/** A note with Close. */
function Closable({ children, onClosed }: { children: ReactNode; onClosed: () => void }) {
  const { box, close } = useLeaving(onClosed);
  return (
    <div ref={box}>
      <NoticeLine onClose={close}>{children}</NoticeLine>
    </div>
  );
}

/** The hint for an iPhone's browser, closed with "Not now". */
function IosHint({ onClosed }: { onClosed: () => void }) {
  const { box, close } = useLeaving(onClosed);
  return (
    <div ref={box}>
      <NoticeLine action={{ label: "Not now", onAct: close }}>
        <b className="td-ios">Add Vuurtoren to your Home Screen</b>
        Tap Share, then Add to Home Screen, so Safari keeps your words and texts.
      </NoticeLine>
    </div>
  );
}
