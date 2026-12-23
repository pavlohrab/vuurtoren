import { Mic, Square } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "./cn.js";
import { shortcutBlocked } from "./ExerciseCard.js";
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

/** The mic for "Say this sentence": tap to talk, tap to stop; then what was heard is sent. */
export function SayIt({
  onHear,
  live,
  onHeard,
  micPlace,
  onBlocked,
}: {
  onHear: ((recording: Blob) => Promise<string>) | undefined;
  live: { start: () => Promise<string>; stop: () => void } | undefined;
  onHeard: (heard: string) => void;
  /** Where the app runs: a refused microphone is allowed in another place on each. */
  micPlace: MicPlace;
  /** Speaking cannot work here, and why. */
  onBlocked?: (cause: MicCause) => void;
  /** Not drawn yet: leave out this sentence, or all speaking, and what a missing server says. */
  onSkip?: () => void;
  onSkipAll?: () => void;
  serverLine?: string;
}) {
  const [state, setState] = useState<"idle" | "on" | "listening">("idle");
  const [why, setWhy] = useState<string | null>(null);
  // The microphone can't work now: the button is off until something may have changed.
  const [blocked, setBlocked] = useState(false);
  useMicAgain(blocked, () => setBlocked(false));
  const noServer = !onHear && !live;
  const off = blocked || noServer;
  const lineId = useId();
  const tellBlocked = useRef(onBlocked);
  tellBlocked.current = onBlocked;
  useEffect(() => {
    if (noServer) tellBlocked.current?.("server");
  }, [noServer]);
  const rec = useRef<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null);
  const alive = useRef(true);
  // The browser is still asking about the microphone: asking again would open a second one.
  const asking = useRef(false);
  // Only on leaving: a new `live` object on a re-render must not stop the listening.
  const liveRef = useRef(live);
  liveRef.current = live;
  const listeningLive = useRef(false);
  useEffect(() => {
    // StrictMode unmounts and mounts again in development.
    alive.current = true;
    return () => {
      alive.current = false;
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
      toggle.current();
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
    setState("on");
    listeningLive.current = true;
    try {
      const heard = await l.start().finally(() => (listeningLive.current = false));
      if (!alive.current) return;
      if (heard.trim()) onHeard(heard);
      else {
        setWhy("Nothing heard. Try again.");
        setState("idle");
      }
    } catch (err) {
      if (!alive.current) return;
      failed(
        err,
        err instanceof Error ? err.message : "Speech recognition didn't work. Try again.",
      );
    }
  };
  const start = async () => {
    if (asking.current) return;
    setWhy(null);
    if (live) return startLive(live);
    let stream: MediaStream | null = null;
    try {
      asking.current = true;
      stream = await navigator.mediaDevices
        .getUserMedia({ audio: true })
        .finally(() => (asking.current = false));
      // Left while the browser asked: nothing would close this one later.
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const mr = new MediaRecorder(stream);
      const parts: Blob[] = [];
      mr.ondataavailable = (ev) => parts.push(ev.data);
      mr.start();
      const open = stream;
      const done = () => open.getTracks().forEach((t) => t.stop());
      // A recorder can stop by itself, on an error.
      mr.onstop = done;
      const sound = () => new Blob(parts, { type: mr.mimeType });
      rec.current = {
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
          try {
            if (mr.state !== "inactive") mr.stop();
          } catch {
            // Leaving: there is nobody to tell, and the microphone is closed below.
          }
          done();
        },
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
      setState("listening");
      live.stop();
      return;
    }
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    setState("listening");
    try {
      const heard = await onHear!(await r.stop());
      // Gone meanwhile (the lesson ended): the answer belongs to no exercise now.
      if (alive.current) onHeard(heard);
    } catch {
      if (!alive.current) return;
      setWhy("Couldn't hear that. Try again.");
      setState("idle");
    }
  };
  const press = () => {
    if (off || state === "listening") return;
    void (state === "on" ? stop() : start());
  };
  toggle.current = press;
  return (
    <div className="ex-say-it">
      <button
        type="button"
        className={cn("ex-mic", state === "on" && "on")}
        disabled={state === "listening"}
        aria-disabled={off || undefined}
        aria-describedby={off ? lineId : undefined}
        onClick={press}
        aria-label={state === "on" ? "Stop and check" : "Start talking"}
      >
        {state === "on" ? <Square size={22} aria-hidden /> : <Mic size={26} aria-hidden />}
      </button>
      <span id={lineId} className="ex-hint" role="status">
        {(noServer ? micLine("server", micPlace) : why) ??
          (state === "on"
            ? "Talking… tap to stop."
            : state === "listening"
              ? "Listening…"
              : "Tap and say it.")}
      </span>
    </div>
  );
}
