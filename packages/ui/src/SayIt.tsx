import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "./cn.js";
import { shortcutBlocked } from "./ExerciseCard.js";

/** The mic for "Say this sentence": tap to talk, tap to stop; then what was heard is sent. */
export function SayIt({
  onHear,
  live,
  onHeard,
}: {
  onHear: ((recording: Blob) => Promise<string>) | undefined;
  live: { start: () => Promise<string>; stop: () => void } | undefined;
  onHeard: (heard: string) => void;
}) {
  const [state, setState] = useState<"idle" | "on" | "listening">("idle");
  const [why, setWhy] = useState<string | null>(null);
  const rec = useRef<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null);
  const alive = useRef(true);
  // Only on leaving: a new `live` object on a re-render must not stop the listening.
  const liveRef = useRef(live);
  liveRef.current = live;
  const listeningLive = useRef(false);
  useEffect(
    () => () => {
      alive.current = false;
      rec.current?.cancel();
      if (listeningLive.current) liveRef.current?.stop();
    },
    [],
  );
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
  if (!onHear && !live)
    return <p className="ex-hint">Speaking needs the server that prepares texts.</p>;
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
      setWhy(err instanceof Error ? err.message : "Speech recognition didn't work. Try again.");
      setState("idle");
    }
  };
  const start = async () => {
    setWhy(null);
    if (live) return startLive(live);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const parts: Blob[] = [];
      mr.ondataavailable = (ev) => parts.push(ev.data);
      mr.start();
      const open = stream;
      const done = () => open.getTracks().forEach((t) => t.stop());
      rec.current = {
        stop: () =>
          new Promise<Blob>((ok) => {
            mr.onstop = () => {
              done();
              ok(new Blob(parts, { type: mr.mimeType }));
            };
            mr.stop();
          }),
        cancel: () => {
          if (mr.state !== "inactive") mr.stop();
          done();
        },
      };
      setState("on");
    } catch (err) {
      // The mic opened but recording didn't start: close it again.
      stream?.getTracks().forEach((t) => t.stop());
      const name = err instanceof DOMException ? err.name : "";
      setWhy(
        name === "NotAllowedError"
          ? "The microphone isn't allowed."
          : name === "NotFoundError"
            ? "No microphone found."
            : "The microphone didn't start.",
      );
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
  toggle.current = () => {
    if (state === "listening") return;
    void (state === "on" ? stop() : start());
  };
  return (
    <div className="ex-say-it">
      <button
        type="button"
        className={cn("ex-mic", state === "on" && "on")}
        disabled={state === "listening"}
        onClick={() => void (state === "on" ? stop() : start())}
        aria-label={state === "on" ? "Stop and check" : "Start talking"}
      >
        {state === "on" ? <Square size={22} aria-hidden /> : <Mic size={26} aria-hidden />}
      </button>
      <span className="ex-hint" role="status">
        {why ??
          (state === "on"
            ? "Talking… tap to stop."
            : state === "listening"
              ? "Listening…"
              : "Tap and say it.")}
      </span>
    </div>
  );
}
