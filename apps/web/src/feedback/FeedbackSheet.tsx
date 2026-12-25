/**
 * The feedback button. One sheet on a phone, a panel on the right on a computer (where the word
 * card opens), with "Point at it". Ways in: the edge tab of test builds, a shake on the phone,
 * Ctrl+Shift+F and the sidebar on a computer, Settings, and "Tell Pavlo" on every error message.
 * It's one conversation between the tester and Pavlo; each report is the next message, and his
 * answers come back as a toast and stay in it.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Button, Input, makeInert, RowLink, Switch, tabFrom, Textarea, useToast } from "@app/ui";
import { Image as ImageIcon, MessageSquareWarning, Mic, Square, X } from "lucide-react";
import { currentDevice } from "../platform/index.js";
import { desktopBridge } from "../desktop/bridge.js";
import { useBackClose } from "../shell/backStack.js";
import { appVersionLabel } from "../version.js";
import { hasReadingFacts, readingFacts } from "./readingFacts.js";
import { screenName } from "./screenName.js";
import {
  canRecord,
  pictureAround,
  describeElement,
  record,
  screenshot,
  type Recorder,
} from "./capture.js";
import {
  conversation,
  deviceLine,
  feedbackName,
  feedbackOn,
  fetchReplies,
  flushQueue,
  markRepliesRead,
  newReport,
  recentErrors,
  rememberSent,
  savedReplies,
  setFeedbackName,
  submit,
  testBuild,
  type Message,
} from "./feedback.js";
import "./feedback.css";
import { shortDay } from "../format.js";

interface OpenOptions {
  /** The error message the user was looking at ("Tell Pavlo"). */
  error?: string;
}

interface FeedbackApi {
  open: (opts?: OpenOptions) => void;
  on: boolean;
  /** Pavlo's answers not seen yet. */
  unread: number;
}

const FeedbackContext = createContext<FeedbackApi>({
  open: () => undefined,
  on: false,
  unread: 0,
});

/** A message that has not gone yet, with what was chosen to go along. */
interface Draft {
  text: string;
  voice: Blob | null;
  withErrors: boolean;
  withLog: boolean;
  withReading: boolean;
  /** The screen was left out. */
  noScreen: boolean;
}

const useFeedback = (): FeedbackApi => useContext(FeedbackContext);

const NARROW = "(max-width: 700px)";
const isNarrow = () => typeof matchMedia === "function" && matchMedia(NARROW).matches;
function followWidth(changed: () => void) {
  if (typeof matchMedia !== "function") return () => undefined;
  const q = matchMedia(NARROW);
  q.addEventListener?.("change", changed);
  return () => q.removeEventListener?.("change", changed);
}

/** How long Undo stays before the report goes. */
const UNDO_MS = 4000;
/** How long Send waits for a picture still being taken. */
const SHOT_WAIT_MS = 4000;
const REPORT_TEXT_LIMIT = 8000;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const on = feedbackOn();
  const device = currentDevice();
  // The sheet on a phone and in a narrow window; the panel on a computer.
  const narrow = useSyncExternalStore(followWidth, isNarrow, () => false);
  const phone = device.kind === "android" || narrow;
  const toast = useToast();
  const [state, setState] = useState<{
    shot: Blob | null;
    /** The picture is still being taken (the panel opens at once; it follows). */
    taking: boolean;
    /** The picture being taken, so Send can wait for it. */
    coming: Promise<Blob | null>;
    error?: string;
    /** Opened over a text: the facts about it may go along. */
    overText: boolean;
    draft: Draft | null;
    /** Counts the messages that came back into the open sheet, which begins anew with each. */
    back?: number;
  } | null>(null);
  // Kept while the app runs: closing the sheet, Undo or a failed send loses no message.
  const draft = useRef<Draft | null>(null);
  /** The sheet that is open holds nothing yet, not even a recording under way. */
  const empty = useRef(true);
  const keepDraft = useCallback((d: Draft | null, nothing: boolean) => {
    draft.current = d;
    empty.current = nothing;
  }, []);
  /** Messages that came back while another one was typed: each waits for an empty sheet. */
  const waiting = useRef<Draft[]>([]);
  const [unread, setUnread] = useState(() => savedReplies().filter((r) => !r.read).length);
  const [talk, setTalk] = useState<Message[]>(() => conversation());
  const showTab = useFeedbackTab();

  // Read through a ref, so `open` stays the same while the sheet opens and closes (the
  // effects below that use it don't start over each time).
  const openNow = useRef(false);
  useEffect(() => {
    openNow.current = state !== null;
  }, [state]);
  const open = useCallback(
    (opts: OpenOptions = {}) => {
      if (!on || openNow.current) return;
      // The panel opens at once; the picture is taken just after it has drawn (the panel and
      // the sheet are left out of it), and shows up when it's ready.
      const coming = new Promise<void>((ok) => setTimeout(ok, 150)).then(() => screenshot());
      setTalk(conversation());
      draft.current ??= waiting.current.shift() ?? null;
      setState({
        shot: null,
        taking: true,
        coming,
        overText: hasReadingFacts(),
        draft: draft.current,
        ...(opts.error ? { error: opts.error } : {}),
      });
      void coming.then((shot) =>
        setState((s) => (s && s.coming === coming ? { ...s, shot, taking: false } : s)),
      );
    },
    [on],
  );

  // Ctrl+Shift+F anywhere on a computer.
  useEffect(() => {
    if (!on || phone) return;
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on, phone, open]);

  // A shake on the phone asks first, so a bumpy tram doesn't open a form.
  useEffect(() => {
    if (!on || !phone || typeof DeviceMotionEvent === "undefined") return;
    let hits: number[] = [];
    let quiet = 0;
    const motion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a) return;
      const g = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
      const now = Date.now();
      if (g < 25 || now < quiet) return;
      hits = [...hits.filter((t) => now - t < 1000), now];
      if (hits.length >= 3) {
        hits = [];
        quiet = now + 10_000;
        toast("Shook the phone?", undefined, { label: "Send feedback", onAct: () => open() });
      }
    };
    window.addEventListener("devicemotion", motion);
    return () => window.removeEventListener("devicemotion", motion);
  }, [on, phone, toast, open]);

  // Kept reports go when the device is online; Pavlo's answers are asked for every minute
  // while the app is on screen.
  useEffect(() => {
    if (!on) return;
    const flush = () => void flushQueue();
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      void fetchReplies()
        .then((news) => {
          if (!news.length) return;
          setTalk(conversation());
          if (openNow.current) {
            markRepliesRead();
            return;
          }
          setUnread(savedReplies().filter((r) => !r.read).length);
          toast("Pavlo answered", news[news.length - 1]!.text.slice(0, 120), {
            label: "Open",
            onAct: () => open(),
          });
        })
        .catch(() => undefined);
    };
    flush();
    ask();
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", ask);
    const t = window.setInterval(ask, 60_000);
    return () => {
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", ask);
      window.clearInterval(t);
    };
  }, [on, toast, open]);

  const api = useMemo(() => ({ open, on, unread }), [open, on, unread]);
  return (
    <FeedbackContext.Provider value={api}>
      {children}
      {on && phone && testBuild() && showTab && !state ? (
        <button type="button" className="fb-edge" data-feedback-skip onClick={() => open()}>
          {unread ? <span className="fb-pip" aria-label="New answer" /> : null}
          Feedback
        </button>
      ) : null}
      {state ? (
        <FeedbackForm
          key={state.back}
          phone={phone}
          shot={state.shot}
          taking={state.taking}
          shotPromise={state.coming}
          overText={state.overText}
          draft={state.draft}
          onDraft={keepDraft}
          {...(state.error ? { error: state.error } : {})}
          unread={unread}
          messages={talk}
          onTalk={() => setTalk(conversation())}
          onClose={() => setState(null)}
          onRead={() => {
            markRepliesRead();
            setUnread(0);
          }}
          onSent={(how) => {
            // The sheet of this report is closed by now; one that is open is another.
            toast(how === "kept" ? "Sends when you're online." : "Sent. Thank you.");
          }}
          onUndoable={(go, unsent) => {
            setState(null);
            draft.current = null;
            // Not over a message that was begun since.
            const back = () => {
              if (draft.current || (openNow.current && !empty.current)) {
                waiting.current.push(unsent);
                return;
              }
              draft.current = unsent;
              setState((s) => s && { ...s, draft: unsent, back: (s.back ?? 0) + 1 });
            };
            let undone = false;
            toast("Sending…", undefined, {
              label: "Undo",
              onAct: () => {
                undone = true;
                back();
              },
            });
            window.setTimeout(() => {
              if (!undone) void go().then((gone) => (gone ? undefined : back()));
            }, UNDO_MS);
          }}
        />
      ) : null}
    </FeedbackContext.Provider>
  );
}

type PictureMode = "point" | "window" | "none";

function FeedbackForm({
  phone,
  shot,
  taking,
  shotPromise,
  overText,
  draft,
  onDraft,
  error,
  unread,
  messages,
  onTalk,
  onClose,
  onRead,
  onSent,
  onUndoable,
}: {
  phone: boolean;
  shot: Blob | null;
  taking: boolean;
  shotPromise: Promise<Blob | null>;
  overText: boolean;
  /** The message as it was left, when it has not gone yet. */
  draft: Draft | null;
  /** `nothing`: no message and no recording under way. */
  onDraft: (d: Draft | null, nothing: boolean) => void;
  error?: string;
  unread: number;
  messages: Message[];
  /** A message was sent: the conversation changed. */
  onTalk: () => void;
  onClose: () => void;
  onRead: () => void;
  onSent: (how: "sent" | "kept") => void;
  /** `go` says whether the message is sent or kept; `unsent` is what comes back when it isn't. */
  onUndoable: (go: () => Promise<boolean>, unsent: Draft) => void;
}) {
  // The screen's name, never its address: an address can hold a word.
  const screen = useRouterState({ select: (s) => screenName(s.location.pathname) });
  const toast = useToast();
  const [text, setText] = useState(draft?.text ?? "");
  // The picture: the one drawn on, else the screenshot (which may still be on its way).
  const [drawn, setDrawn] = useState<Blob | null>(null);
  const picture = drawn ?? shot;
  const [chosen, setMode] = useState<PictureMode>(draft?.noScreen ? "none" : "window");
  // No picture could be taken: none goes.
  const mode: PictureMode = chosen === "window" && !taking && !picture ? "none" : chosen;
  const [picked, setPicked] = useState<{ name: string; crop: Blob | null } | null>(null);
  const [picking, setPicking] = useState(false);
  const [withErrors, setWithErrors] = useState(draft?.withErrors ?? true);
  // On a computer: the language server's log goes with it (a file Pavlo reads).
  const nlpLog = desktopBridge()?.nlpLog;
  const [withLog, setWithLog] = useState(draft?.withLog ?? true);
  const [withReading, setWithReading] = useState(draft?.withReading ?? true);
  const [name, setName] = useState(feedbackName);
  const [voice, setVoice] = useState<Blob | null>(draft?.voice ?? null);
  const [recording, setRecording] = useState(false);
  const [drawing, setDrawing] = useState(false);
  /** The browser makes the drawn picture after the drawing has closed: Send waits for it. */
  const lastDrawn = useRef<Promise<Blob | null> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const kind = currentDevice().kind;
  const pictureUrl = useObjectUrl(
    mode === "point" ? (picked?.crop ?? null) : mode === "window" ? picture : null,
  );

  useEffect(() => {
    if (unread) onRead();
  }, [unread, onRead]);

  const now = useMemo<Draft>(
    () => ({ text, voice, withErrors, withLog, withReading, noScreen: chosen === "none" }),
    [text, voice, withErrors, withLog, withReading, chosen],
  );
  useEffect(() => {
    const said = !!now.text.trim() || !!now.voice;
    onDraft(said ? now : null, !said && !recording);
  }, [now, recording, onDraft]);

  // The sheet takes the focus, for the keyboard and a screen reader, and gives it back.
  const sheet = useRef<HTMLElement>(null);
  const drawOn = useRef<HTMLButtonElement>(null);
  const before = useRef<Element | null>(null);
  useEffect(() => {
    before.current = document.activeElement;
    sheet.current?.focus({ preventScroll: true });
  }, []);
  // On a phone it is modal: Tab stays in it and the page under it is inert.
  useEffect(() => {
    const el = sheet.current;
    // Drawing and pointing lie over the sheet, outside it.
    if (!phone || drawing || picking || !el) return;
    const rest: Element[] = [];
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement)
      rest.push(...[...(n.parentElement?.children ?? [])].filter((c) => c !== n));
    const lift = makeInert(rest);
    const key = (e: KeyboardEvent) => tabFrom(e, el, { modal: true, tabs: false });
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      lift();
    };
  }, [phone, drawing, picking]);
  // After the page is live again (above): an inert element takes no focus.
  useEffect(
    () => () => {
      if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true });
    },
    [],
  );

  // Android's back gesture closes the innermost thing too. Without this the app went back a
  // whole page, which at the start of the app left a black window.
  useBackClose(true, () => {
    if (drawing) setDrawing(false);
    else if (picking) setPicking(false);
    else onClose();
  });

  // Esc closes (not while pointing: there it stops pointing). The document hears the key after a
  // menu or dialog over the panel and before the window, where the page under it listens.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Esc closes the innermost thing: the drawing, then pointing, then the panel.
      if (drawing) return; // the drawing handles its own Esc (it keeps what was drawn)
      e.preventDefault();
      if (picking) setPicking(false);
      else onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [picking, drawing, onClose]);

  const lastError = error ?? recentErrors()[0];
  const textLength = text.trim().length;
  const showTextCount = textLength >= REPORT_TEXT_LIMIT - 1000;
  const send = () => {
    if (textLength > REPORT_TEXT_LIMIT) {
      setErr("Feedback can contain up to 8,000 characters.");
      return;
    }
    // Words, a voice note or a picture that is there (not still being taken).
    const hasPicture =
      mode === "point" ? !!picked?.crop : mode === "window" ? !!(drawn ?? shot) : false;
    if (!text.trim() && !voice && !hasPicture) {
      setErr("Say what went wrong first.");
      return;
    }
    const report = newReport({
      text,
      screen,
      kind,
      userAgent: navigator.userAgent,
      picked: mode === "point" ? picked?.name : undefined,
      error,
      // Only when the sheet has shown that there are errors.
      withErrors: withErrors && lastError !== undefined,
    });
    const pointed = mode === "point" ? (picked?.crop ?? null) : null;
    const window_ = mode === "window";
    // Read now: in the time for Undo another text can be opened.
    const reading = overText && withReading ? readingFacts() : null;
    onUndoable(async () => {
      try {
        // Sent before the picture was ready: it waits for it.
        // A picture still on its way after 4 s isn't waited for: the report goes without it.
        const screenshot = window_
          ? ((await lastDrawn.current) ??
            drawn ??
            (await Promise.race([
              shotPromise,
              new Promise<null>((ok) => setTimeout(() => ok(null), SHOT_WAIT_MS)),
            ])))
          : pointed;
        // From a text: what the reader showed goes in the log too, on a phone as well.
        const server = nlpLog && withLog ? await nlpLog().catch(() => null) : null;
        const logText = [reading ? `Reading\n${reading}` : null, server]
          .filter(Boolean)
          .join("\n\n");
        const log = logText ? new Blob([logText], { type: "text/plain" }) : null;
        const how = await submit(report, { screenshot, voice, log });
        rememberSent(report, { picture: !!screenshot, voice: !!voice }, screen);
        onTalk();
        onSent(how);
        return true;
      } catch (e) {
        toast("Feedback not sent", e instanceof Error ? e.message : String(e));
        return false;
      }
    }, now);
  };

  const facts = [appVersionLabel(), deviceLine(navigator.userAgent, kind), screen];
  /** A choice of what goes with the message: on, or struck through. */
  const choice = (label: string, chosen: boolean, set: (on: boolean) => void) => (
    <button
      type="button"
      className={`fb-chip${chosen ? " on" : " off"}`}
      aria-pressed={chosen}
      onClick={() => set(!chosen)}
    >
      {label}
    </button>
  );
  const leaveOut = (
    <button type="button" className="k-link k-link--sm" onClick={() => setMode("none")}>
      Leave the screen out
    </button>
  );

  const title = (
    <h2 id="fb-title" className="fb-title">
      <span>Send feedback</span>
      <button type="button" className="fb-close" aria-label="Close" onClick={onClose}>
        <X size={18} aria-hidden />
      </button>
    </h2>
  );

  const body = (
    <>
      <p className="fb-intro">
        Write what happened, or record it. Your message and a picture of this screen go to Pavlo.
      </p>
      <Textarea
        className="fb-text"
        aria-label="What happened?"
        aria-describedby={showTextCount ? "fb-text-count" : undefined}
        placeholder="What happened?"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setErr(null);
        }}
        rows={4}
      />
      {showTextCount ? (
        <p id="fb-text-count" className="fb-text-count">
          {textLength.toLocaleString("en")} / {REPORT_TEXT_LIMIT.toLocaleString("en")} characters
        </p>
      ) : null}
      <Input
        label="Your name (optional)"
        value={name}
        maxLength={60}
        onChange={(e) => {
          setName(e.target.value);
          setFeedbackName(e.target.value);
        }}
        autoComplete="given-name"
      />
      {mode === "point" ? (
        <p className="fb-hint">
          {picked ? (
            <>
              Pointed at <b>{picked.name}</b>.{" "}
              <button type="button" className="fb-link" onClick={() => setPicking(true)}>
                Point again
              </button>{" "}
            </>
          ) : (
            "Click the thing that's wrong. "
          )}
          <button type="button" className="fb-link" onClick={() => setMode("window")}>
            The whole screen instead
          </button>
        </p>
      ) : null}
      {mode === "window" && taking && !drawn ? (
        <p className="fb-hint" role="status">
          Taking a picture of the screen…
        </p>
      ) : null}
      {mode === "none" ? (
        <div className="fb-shot-row">
          <span className="fb-hint">The screen is left out.</span>
          {picture || taking ? (
            <button type="button" className="k-link k-link--sm" onClick={() => setMode("window")}>
              Add the screen
            </button>
          ) : null}
        </div>
      ) : (
        <div className="fb-shot-row">
          {pictureUrl ? (
            <img
              className="fb-shot"
              src={pictureUrl}
              alt={mode === "point" ? "Around what you pointed at" : "A picture of this screen"}
            />
          ) : null}
          {leaveOut}
        </div>
      )}
      {mode === "window" && pictureUrl ? (
        <div className="fb-shot-tools">
          <Button ref={drawOn} size="sm" variant="ghost" onClick={() => setDrawing(true)}>
            Draw on it
          </Button>
          {!phone ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setMode("point");
                setPicking(true);
              }}
            >
              Point at it instead
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="fb-chips" role="group" aria-label="What goes with it">
        {facts.map((f) => (
          <span key={f} className="fb-fact">
            {f}
          </span>
        ))}
        {lastError ? choice("Last errors", withErrors, setWithErrors) : null}
        {nlpLog ? choice("Language server log", withLog, setWithLog) : null}
        {overText
          ? choice("Facts about the text you are reading", withReading, setWithReading)
          : null}
      </div>
      {err ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {err}
        </p>
      ) : null}
      <VoiceNote
        voice={voice}
        onVoice={setVoice}
        onRecording={setRecording}
        render={(mic, status) => (
          <>
            {status ? <div className="fb-rec">{status}</div> : null}
            <div className="fb-acts">
              {mic}
              <Button variant="primary" size="lg" onClick={send}>
                Send
              </Button>
            </div>
          </>
        )}
      />
      <Thread messages={messages} unread={unread} />
    </>
  );

  return (
    <>
      {/* The same elements at every width: a recording in them goes on when it changes. */}
      <div
        className={phone ? "fb-scrim" : "fb-dock"}
        data-feedback-skip
        onClick={phone ? onClose : undefined}
      >
        <section
          ref={sheet}
          tabIndex={-1}
          className={phone ? "fb-sheet" : "fb-pane"}
          data-look="0.5"
          data-feedback-skip
          role="dialog"
          aria-modal={phone ? true : undefined}
          aria-labelledby="fb-title"
          onClick={phone ? (e) => e.stopPropagation() : undefined}
        >
          {phone ? <div className="fb-grab" aria-hidden /> : null}
          {title}
          {body}
        </section>
      </div>
      {picking ? (
        <PointAtIt
          onPick={async (el) => {
            setPicking(false);
            // The thing itself, pictured directly (scrolled areas as they stand).
            setPicked({ name: describeElement(el), crop: null });
            const crop = await pictureAround(el);
            setPicked({ name: describeElement(el), crop });
          }}
          onCancel={() => setPicking(false)}
        />
      ) : null}
      {drawing && picture ? (
        <DrawOn
          picture={picture}
          onDone={(coming) => {
            setDrawing(false);
            drawOn.current?.focus({ preventScroll: true });
            if (!coming) return;
            lastDrawn.current = coming;
            void coming.then((b) => b && setDrawn(b));
          }}
        />
      ) : null}
    </>
  );
}

function useObjectUrl(blob: Blob | null): string | null {
  // Each run of the effect makes its own URL and revokes it on cleanup, so React's double run in
  // development never leaves a revoked URL on screen.
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const made = blob ? URL.createObjectURL(blob) : null;
    void Promise.resolve().then(() => setUrl(made));
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  }, [blob]);
  return url;
}

/** "12:40" today, "Mon" this week, else "3 Nov". */
function when(at: number): string {
  const d = new Date(at);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (now.getTime() - at < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: "short" });
  return shortDay(d);
}

/** The conversation with Pavlo, oldest first; an answer not seen yet is scrolled to. */
function Thread({ messages, unread }: { messages: Message[]; unread: number }) {
  const end = useRef<HTMLDivElement>(null);
  const first = useRef({ count: messages.length, unread });
  useEffect(() => {
    if (first.current.unread || messages.length > first.current.count)
      end.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);
  if (!messages.length) return null;
  return (
    <div className="fb-thread" role="log" aria-label="Your messages with Pavlo">
      {messages.map((m) =>
        m.who === "me" ? (
          <div key={m.id} className="fb-msg fb-msg--me">
            {m.picture || m.voice ? (
              <span className="fb-msg-tags">
                {m.picture ? (
                  <span>
                    <ImageIcon size={12} aria-hidden /> Picture
                  </span>
                ) : null}
                {m.voice ? (
                  <span>
                    <Mic size={12} aria-hidden /> Voice note
                  </span>
                ) : null}
              </span>
            ) : null}
            {m.text ? <span>{m.text}</span> : null}
            <small className="fb-meta">
              {["You", when(m.at), ...m.facts.split(" · ")].map((fact, i) => (
                <span key={i}>{fact}</span>
              ))}
            </small>
          </div>
        ) : (
          <div key={`${m.report}-${m.at}`} className="fb-msg fb-msg--him">
            <span className="fb-who">Pavlo</span>
            <span>{m.text}</span>
            <small>{when(m.at)}</small>
          </div>
        ),
      )}
      <div ref={end} />
    </div>
  );
}

/** Tap the mic to talk, tap again to stop; a minute at most. */
function VoiceNote({
  voice,
  onVoice,
  onRecording,
  render,
}: {
  voice: Blob | null;
  onVoice: (b: Blob | null) => void;
  onRecording: (on: boolean) => void;
  /** Lays out the mic button (in the compose row) and what's going on (above it). */
  render: (mic: ReactNode, status: ReactNode) => ReactNode;
}) {
  const rec = useRef<Recorder | null>(null);
  const [on, setOn] = useState(false);
  const [bars, setBars] = useState<number[]>([]);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const [why, setWhy] = useState<string | null>(null);
  const url = useObjectUrl(voice);

  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const tick = () => {
      const l = rec.current?.level() ?? 0;
      setBars((b) => [...b.slice(-23), 4 + l * 20]);
      setNow(Date.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  useEffect(() => () => rec.current?.cancel(), []);
  useEffect(() => onRecording(on), [on, onRecording]);

  const stop = async () => {
    const r = rec.current;
    rec.current = null;
    setOn(false);
    if (r) onVoice(await r.stop());
  };
  const start = async () => {
    setWhy(null);
    try {
      rec.current = await record(() => void stop());
      setStarted(Date.now());
      setNow(Date.now());
      setBars([]);
      setOn(true);
    } catch (e) {
      // Say what happened: a refusal, no microphone at all, or something else.
      const name = e instanceof DOMException ? e.name : "";
      setWhy(
        name === "NotAllowedError" || name === "SecurityError"
          ? "The microphone isn't allowed. You can type instead."
          : name === "NotFoundError"
            ? "No microphone found. You can type instead."
            : "The microphone didn't start. You can type instead.",
      );
    }
  };
  const secs = Math.floor((now - started) / 1000);
  const mic = canRecord() ? (
    <Button
      size="lg"
      className={on ? "fb-mic on" : "fb-mic"}
      onClick={() => void (on ? stop() : start())}
    >
      {on ? <Square size={15} aria-hidden /> : <Mic size={17} aria-hidden />}
      {on ? "Stop recording" : voice ? "Record again" : "Record"}
    </Button>
  ) : null;
  const status = on ? (
    <>
      <span className="fb-wave" aria-hidden>
        {bars.map((h, i) => (
          <i key={i} style={{ height: `${h}px` }} />
        ))}
      </span>
      <span className="fb-hint">
        {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
      </span>
    </>
  ) : voice && url ? (
    <>
      <audio className="fb-audio" src={url} controls />
      <button type="button" className="fb-link" onClick={() => onVoice(null)}>
        Remove
      </button>
    </>
  ) : why ? (
    <span className="fb-hint" role="alert">
      {why}
    </span>
  ) : null;
  return <>{render(mic, status)}</>;
}

/** "Point at it": the thing under the pointer gets an outline; a click picks it. */
function PointAtIt({ onPick, onCancel }: { onPick: (el: Element) => void; onCancel: () => void }) {
  const [box, setBox] = useState<DOMRect | null>(null);
  const under = (x: number, y: number) =>
    document
      .elementsFromPoint(x, y)
      .find(
        (el) =>
          !el.closest("[data-feedback-skip]") &&
          !el.classList.contains("fb-point") &&
          el !== document.body &&
          el !== document.documentElement,
      ) ?? null;
  return (
    <div
      className="fb-point"
      data-feedback-skip
      onMouseMove={(e) => setBox(under(e.clientX, e.clientY)?.getBoundingClientRect() ?? null)}
      onClick={(e) => {
        const el = under(e.clientX, e.clientY);
        if (el) onPick(el);
        else onCancel();
      }}
    >
      {box ? (
        <span
          className="fb-point-box"
          style={{
            left: box.left - 4,
            top: box.top - 4,
            width: box.width + 8,
            height: box.height + 8,
          }}
        />
      ) : null}
      <span className="fb-point-tip">
        <span>Click the thing that's wrong</span>
        <span>Esc to stop</span>
      </span>
    </div>
  );
}

/**
 * Draw on the screenshot with a finger or the mouse: red lines. A bar on top says what this is,
 * with Cancel and Done; Esc is Done (it keeps what was drawn), and only closes the drawing.
 */
function DrawOn({
  picture,
  onDone,
}: {
  picture: Blob;
  /** Closes it at once: the picture may still be on its way. Null for Cancel. */
  onDone: (coming: Promise<Blob | null> | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const done = useCallback(() => {
    const c = canvas.current;
    if (c) onDone(new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85)));
  }, [onDone]);
  useEffect(() => {
    void createImageBitmap(picture).then((img) => {
      const c = canvas.current;
      if (!c) return;
      c.width = img.width;
      c.height = img.height;
      c.getContext("2d")?.drawImage(img, 0, 0);
    });
  }, [picture]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      done();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [done]);
  const at = (e: React.PointerEvent) => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * c.width,
      y: ((e.clientY - r.top) / r.height) * c.height,
    };
  };
  return (
    <div className="fb-draw" data-feedback-skip role="dialog" aria-labelledby="fb-draw-title">
      <div className="fb-draw-bar">
        <span id="fb-draw-title" className="fb-draw-title">
          Draw on the picture
        </span>
        <Button onClick={() => onDone(null)}>Cancel</Button>
        <Button variant="primary" onClick={done}>
          Done
        </Button>
      </div>
      <canvas
        ref={canvas}
        className="fb-draw-canvas"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          last.current = at(e);
        }}
        onPointerMove={(e) => {
          if (!last.current) return;
          const g = canvas.current!.getContext("2d")!;
          const p = at(e);
          g.strokeStyle = "#b5432e";
          g.lineWidth = Math.max(4, canvas.current!.width / 160);
          g.lineCap = "round";
          g.beginPath();
          g.moveTo(last.current.x, last.current.y);
          g.lineTo(p.x, p.y);
          g.stroke();
          last.current = p;
        }}
        onPointerUp={() => (last.current = null)}
      />
    </div>
  );
}

/** The sidebar's "Send feedback" on a computer, with its key. */
export function FeedbackNavItem() {
  const { open, on, unread } = useFeedback();
  if (!on || currentDevice().kind === "android") return null;
  return (
    <button
      type="button"
      className="nav-link nav-link--secondary fb-nav"
      onClick={() => open()}
      title="Send feedback (Ctrl+Shift+F)"
    >
      <MessageSquareWarning size={18} />
      <span className="nav-label">Send feedback</span>
      {unread ? (
        <span className="fb-count" aria-label={`${unread} new`}>
          {unread}
        </span>
      ) : null}
    </button>
  );
}

/** A dot on the phone's More button when Pavlo answered; its name has the number. */
export function FeedbackDot() {
  const { on, unread } = useFeedback();
  return on && unread ? (
    <span className="fb-pip fb-pip--more" role="img" aria-label={`${unread} new`} />
  ) : null;
}

/** "Tell Pavlo" under an error message: the sheet opens with the error in it. */
export function TellPavlo({
  error,
  label = "Tell Pavlo",
  link = false,
}: {
  error: string;
  label?: string;
  /** Looks like a link, beside a page's filled button. */
  link?: boolean;
}) {
  const { open, on } = useFeedback();
  if (!on) return null;
  if (link) {
    return (
      <button type="button" className="k-link" onClick={() => open({ error })}>
        {label}
      </button>
    );
  }
  return (
    <Button size="sm" variant="ghost" onClick={() => open({ error })}>
      {label}
    </Button>
  );
}

const TAB_KEY = "vuurtoren.feedback.tab";
const TAB_EVENT = "vuurtoren-feedback-tab";

function readTab(): boolean {
  try {
    return localStorage.getItem(TAB_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Is the Feedback tab on the screen's edge shown (phone, test builds)? On unless turned off. */
function useFeedbackTab(): boolean {
  const [on, setOn] = useState(readTab);
  useEffect(() => {
    const changed = () => setOn(readTab());
    window.addEventListener(TAB_EVENT, changed);
    return () => window.removeEventListener(TAB_EVENT, changed);
  }, []);
  return on;
}

function setFeedbackTab(on: boolean): void {
  try {
    if (on) localStorage.removeItem(TAB_KEY);
    else localStorage.setItem(TAB_KEY, "off");
  } catch {
    // Blocked storage: the tab stays as it is.
  }
  window.dispatchEvent(new Event(TAB_EVENT));
}

/** Settings → This app: Send feedback with the number of new answers, and the tab in test builds. */
export function FeedbackRow() {
  const { open, on, unread } = useFeedback();
  const [tab, setTab] = useState(readTab);
  if (!on) return null;
  return (
    <>
      <li>
        <RowLink
          label="Send feedback"
          {...(unread
            ? {
                end: (
                  <span className="fb-count" aria-label={`${unread} new`}>
                    {unread}
                  </span>
                ),
              }
            : {})}
          onOpen={() => open()}
        />
      </li>
      {testBuild() && currentDevice().kind === "android" ? (
        <li>
          <label className="k-row">
            <span className="k-row-main k-control-label">
              Show the Feedback tab on the side of the screen
            </span>
            <Switch
              checked={tab}
              onCheckedChange={(on) => {
                setTab(on);
                setFeedbackTab(on);
              }}
            />
          </label>
        </li>
      ) : null}
    </>
  );
}
