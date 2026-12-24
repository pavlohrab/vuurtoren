import { Mic } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "./Button.js";
import { cn } from "./cn.js";
import { shortcutBlocked, useFoot } from "./exercise/shared.js";
import { micCause, micLine, type MicCause, type MicPlace } from "./microphone.js";

/**
 * Calls `onBack` when the microphone may work again while the button is off: the learner went away
 * (to the settings) and came back, the browser's permission changed, or a microphone was connected.
 */
function useMicAgain(off: boolean, onBack: () => void) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!off) return;
    // Only after going away: the focus that returns from the permission question itself comes
    // after the refusal too.
    let away = false;
    const left = () => {
      away = true;
    };
    const here = () => {
      if (away) back.current();
    };
    const seen = () => (document.visibilityState === "hidden" ? left() : here());
    const connected = () => back.current();
    window.addEventListener("blur", left);
    window.addEventListener("focus", here);
    document.addEventListener("visibilitychange", seen);
    const devices = navigator.mediaDevices as MediaDevices | undefined;
    devices?.addEventListener?.("devicechange", connected);
    // Allowing it beside the web address may never take the focus from the page.
    let status: PermissionStatus | undefined;
    let gone = false;
    const changed = () => {
      if (status?.state !== "denied") back.current();
    };
    void (async () => {
      try {
        const found = await navigator.permissions.query({ name: "microphone" });
        if (gone) return;
        status = found;
        status.addEventListener("change", changed);
      } catch {
        // This browser doesn't tell: coming back to the page does it.
      }
    })();
    return () => {
      gone = true;
      window.removeEventListener("blur", left);
      window.removeEventListener("focus", here);
      document.removeEventListener("visibilitychange", seen);
      devices?.removeEventListener?.("devicechange", connected);
      status?.removeEventListener("change", changed);
    };
  }, [off]);
}

/** A press shorter than this is a tap: it starts, and the next one stops. */
const TAP_MS = 300;
/** A click without a pointer this soon after one belongs to the same press (TalkBack). */
const SAME_PRESS_MS = 500;
const NOTHING_HEARD = "Nothing heard. Try again.";

interface Recording {
  stop: () => Promise<Blob>;
  cancel: () => void;
}

/**
 * The mic for "Say this sentence": hold and let go, or tap to start and tap to stop; then what was
 * heard is sent.
 */
export function SayIt({
  onHear,
  live,
  onHeard,
  micPlace,
  onBlocked,
  onSkip,
  onSkipAll,
  serverLine,
  onFoot,
}: {
  onHear: ((recording: Blob) => Promise<string>) | undefined;
  live: { start: () => Promise<string>; stop: () => void } | undefined;
  onHeard: (heard: string) => void;
  /** Where the app runs: a refused microphone is allowed in another place on each. */
  micPlace: MicPlace;
  /** Speaking cannot work here, and why. */
  onBlocked?: (cause: MicCause) => void;
  /** Leave out this sentence, or all speaking of the lesson. */
  onSkip?: () => void;
  onSkipAll?: () => void;
  serverLine?: string;
  /** In a lesson: the button and the ways past go to the bottom bar. */
  onFoot?: (foot: ReactNode) => void;
}) {
  const [state, setState] = useState<"idle" | "on" | "listening">("idle");
  const [why, setWhy] = useState<string | null>(null);
  // The microphone can't work now: the button is off until something may have changed.
  const [blocked, setBlocked] = useState(false);
  // It works again, so the line about it is no longer true.
  useMicAgain(blocked, () => {
    setBlocked(false);
    setWhy(null);
  });
  const noServer = !onHear && !live;
  const off = blocked || noServer;
  const lineId = useId();
  const tellBlocked = useRef(onBlocked);
  tellBlocked.current = onBlocked;
  useEffect(() => {
    if (noServer) tellBlocked.current?.("server");
  }, [noServer]);
  const rec = useRef<Recording | null>(null);
  const alive = useRef(true);
  // The browser is still asking about the microphone: asking again would open a second one.
  const asking = useRef(false);
  // Only on leaving: a new `live` object on a re-render must not stop the listening.
  const liveRef = useRef(live);
  liveRef.current = live;
  const listeningLive = useRef(false);
  // Counts the listens. One that was given up says and sends nothing.
  const run = useRef(0);
  // The finger or the space bar that is down now, and since when.
  const press = useRef<number | null>(null);
  // Which finger or mouse that is; the space bar has none.
  const finger = useRef<number | undefined>(undefined);
  const pointed = useRef(0);
  // The press has lasted long enough to be a hold: letting go will stop it.
  const [held, setHeld] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Held and let go before the microphone was ready, as during the system's question.
  const letGo = useRef(false);
  useEffect(() => {
    // StrictMode unmounts and mounts again in development.
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(holdTimer.current);
      rec.current?.cancel();
      if (listeningLive.current) liveRef.current?.stop();
    };
  }, []);
  // M starts and stops the mic, like a tap.
  const toggle = useRef<() => void>(() => undefined);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (!/^m$/i.test(ev.key) || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      // Not while typing, or while a dialog (the word card) owns the keys.
      if (shortcutBlocked(ev)) return;
      ev.preventDefault();
      // A key held down repeats, and the first repeat would stop it again.
      if (!ev.repeat) toggle.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  /** Listening didn't start: say why, and turn the button off when another try can't help. */
  const failed = (err: unknown, line: string) => {
    const cause = micCause(err);
    setWhy(cause ? micLine(cause, micPlace) : line);
    setState("idle");
    if (!cause) return;
    setBlocked(true);
    onBlocked?.(cause);
  };
  /** The phone listens itself and stops after a pause, or on the second tap. */
  const startLive = async (l: NonNullable<typeof live>) => {
    const mine = ++run.current;
    setState("on");
    listeningLive.current = true;
    try {
      const heard = await l.start().finally(() => (listeningLive.current = false));
      if (!alive.current || mine !== run.current) return;
      if (heard.trim()) onHeard(heard);
      else {
        setWhy(NOTHING_HEARD);
        setState("idle");
      }
    } catch (err) {
      if (!alive.current || mine !== run.current) return;
      failed(
        err,
        err instanceof Error ? err.message : "Speech recognition didn't work. Try again.",
      );
    }
  };
  const start = async () => {
    if (rec.current || listeningLive.current) return;
    setWhy(null);
    // A new try, also while the browser still asks: the microphone it gives is for this one.
    letGo.current = false;
    if (asking.current) return;
    if (live) return startLive(live);
    const mine = ++run.current;
    let stream: MediaStream | null = null;
    try {
      asking.current = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } finally {
        asking.current = false;
      }
      // Left, let go or gone elsewhere while the browser asked: nothing would close this one later.
      if (!alive.current || letGo.current || mine !== run.current) {
        stream.getTracks().forEach((t) => t.stop());
        if (alive.current && letGo.current)
          setWhy("The microphone is ready now. Hold the button and speak.");
        return;
      }
      const mr = new MediaRecorder(stream);
      const parts: Blob[] = [];
      mr.ondataavailable = (ev) => parts.push(ev.data);
      mr.start();
      const open = stream;
      const done = () => open.getTracks().forEach((t) => t.stop());
      const sound = () => new Blob(parts, { type: mr.mimeType });
      const recording: Recording = {
        stop: () =>
          new Promise<Blob>((ok, fail) => {
            // Stopped already: it won't say so again.
            if (mr.state === "inactive") return ok(sound());
            mr.onstop = () => {
              done();
              ok(sound());
            };
            try {
              mr.stop();
            } catch (err) {
              done();
              fail(err);
            }
          }),
        cancel: () => {
          // Given up on purpose: nothing to say about it.
          mr.onstop = done;
          try {
            if (mr.state !== "inactive") mr.stop();
          } catch {
            // Leaving: there is nobody to tell, and the microphone is closed below.
          }
          done();
        },
      };
      rec.current = recording;
      // A recorder can stop by itself, as when the microphone is unplugged.
      mr.onstop = () => {
        done();
        if (!alive.current || rec.current !== recording) return;
        rec.current = null;
        setWhy(NOTHING_HEARD);
        setState("idle");
      };
      setState("on");
    } catch (err) {
      // The mic opened but recording didn't start: close it again.
      stream?.getTracks().forEach((t) => t.stop());
      if (alive.current) failed(err, "The microphone didn't start.");
    }
  };
  const stop = async () => {
    if (live) {
      // It may have stopped by itself while the button was still held.
      if (!listeningLive.current) return;
      setState("listening");
      live.stop();
      return;
    }
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    const mine = run.current;
    setState("listening");
    try {
      const heard = await onHear!(await r.stop());
      // Gone meanwhile (the lesson ended): the answer belongs to no exercise now.
      if (!alive.current || mine !== run.current) return;
      if (heard.trim()) return onHeard(heard);
      // Silence, as from a muted microphone, is not an answer.
      setWhy(NOTHING_HEARD);
      setState("idle");
    } catch {
      if (!alive.current) return;
      setWhy("Couldn't hear that. Try again.");
      setState("idle");
    }
  };
  const release = () => {
    press.current = null;
    clearTimeout(holdTimer.current);
    setHeld(false);
  };
  /** A finger or the space bar goes down: start, or stop what a tap started. */
  const down = (id?: number) => {
    // A second finger while one is down is left alone.
    const other = id !== undefined && finger.current !== undefined && id !== finger.current;
    if (off || state === "listening" || (press.current !== null && other)) return;
    release();
    if (state === "on") return void stop();
    press.current = Date.now();
    finger.current = id;
    holdTimer.current = setTimeout(() => setHeld(true), TAP_MS);
    void start();
  };
  /** It comes up, wherever it is by then. A tap leaves the microphone open. */
  const up = () => {
    const since = press.current;
    release();
    if (since === null || Date.now() - since < TAP_MS) return;
    if (live || rec.current) void stop();
    else letGo.current = true;
  };
  /** The M key, and a screen reader's click: as a tap. */
  const tap = () => {
    if (off || state === "listening") return;
    void (state === "on" ? stop() : start());
  };
  toggle.current = tap;
  /** A call, another app or a touch taken away: close the microphone and send nothing. */
  const giveUp = () => {
    release();
    if (!rec.current && !listeningLive.current) {
      letGo.current = true;
      return;
    }
    run.current++;
    rec.current?.cancel();
    rec.current = null;
    if (listeningLive.current) live?.stop();
    setState("idle");
  };
  const events = useRef({ up, giveUp });
  events.current = { up, giveUp };
  const onPhone = !!live;
  useEffect(() => {
    const lift = (ev: PointerEvent) => {
      if (ev.pointerId === finger.current) events.current.up();
    };
    const cancel = (ev: PointerEvent) => {
      if (press.current !== null && ev.pointerId === finger.current) events.current.giveUp();
    };
    // The space bar may come up after the focus has moved away.
    const keyUp = (ev: KeyboardEvent) => {
      if (ev.key !== " " || press.current === null || finger.current !== undefined) return;
      ev.preventDefault();
      events.current.up();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") events.current.giveUp();
    };
    // Android's own question takes the focus, and the phone's listening waits for it.
    const away = () => {
      if (!onPhone && rec.current) events.current.giveUp();
    };
    window.addEventListener("pointerup", lift);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", away);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointerup", lift);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", away);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [onPhone]);
  const line =
    (noServer ? (serverLine ?? micLine("server", micPlace)) : why) ??
    (state === "on"
      ? held
        ? "Talking… let go to stop."
        : "Talking… tap to stop."
      : state === "listening"
        ? "Listening…"
        : "");
  return useFoot(
    onFoot,
    <div className="ex-foot ex-say-it">
      <p id={lineId} className="ex-mic-line" role="status">
        {line}
      </p>
      <Button
        variant="primary"
        className={cn("ex-mic", state === "on" && "on")}
        aria-pressed={state === "on"}
        aria-disabled={off || state === "listening" || undefined}
        aria-describedby={off ? lineId : undefined}
        onPointerDown={(ev) => {
          pointed.current = Date.now();
          if (ev.button === 0) down(ev.pointerId);
        }}
        onKeyDown={(ev) => {
          // Enter is a click. Held down, it would start and stop over and over.
          if (ev.key === "Enter" && ev.repeat) ev.preventDefault();
          if (ev.key !== " ") return;
          ev.preventDefault();
          if (!ev.repeat) down();
        }}
        onKeyUp={(ev) => {
          // Or the button would click as well.
          if (ev.key === " ") ev.preventDefault();
        }}
        onClick={(ev) => {
          if (ev.detail === 0 && Date.now() - pointed.current > SAME_PRESS_MS) tap();
        }}
        onContextMenu={(ev) => ev.preventDefault()}
      >
        <Mic size={18} aria-hidden />
        Hold to speak
      </Button>
      {onSkip || onSkipAll ? (
        <div className="ex-ways">
          {onSkip ? (
            <button type="button" className="k-link ex-way" onClick={onSkip}>
              Skip
            </button>
          ) : null}
          {onSkipAll ? (
            <button type="button" className="k-link ex-way" onClick={onSkipAll}>
              I can&rsquo;t talk now <kbd className="ex-key">S</kbd>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>,
  );
}
