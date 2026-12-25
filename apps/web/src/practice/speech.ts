/**
 * Text-to-speech for dictation exercises, via the browser's Web Speech API. Works only when the
 * browser offers a Dutch (nl-*) voice; callers skip dictation otherwise.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

function synth(): SpeechSynthesis | null {
  return typeof window !== "undefined" && "speechSynthesis" in window && window.speechSynthesis
    ? window.speechSynthesis
    : null;
}

/** The first installed Dutch voice, or null. */
export function dutchVoice(): SpeechSynthesisVoice | null {
  const s = synth();
  return s?.getVoices().find((v) => v.lang.toLowerCase().startsWith("nl")) ?? null;
}

/** How long the voices of the browser were waited for already. */
const waitedFor = new WeakMap<SpeechSynthesis, number>();

/**
 * Whether a Dutch voice is available. Browsers often load voices asynchronously, so this waits
 * up to `timeoutMs` for the first `voiceschanged` event when the list is still empty. It waits that
 * long once: after it, a voice that comes later is in the list.
 */
export async function dutchVoiceAvailable(timeoutMs = 1000): Promise<boolean> {
  const s = synth();
  if (!s) return false;
  if (dutchVoice()) return true;
  if ((waitedFor.get(s) ?? 0) >= timeoutMs) return false;
  await new Promise<void>((resolve) => {
    const done = () => {
      s.removeEventListener?.("voiceschanged", done);
      resolve();
    };
    s.addEventListener?.("voiceschanged", done);
    setTimeout(done, timeoutMs);
  });
  waitedFor.set(s, Math.max(timeoutMs, waitedFor.get(s) ?? 0));
  return dutchVoice() !== null;
}

/** In a browser without a Dutch voice: Practice and Exam say the same. */
export const NO_VOICE_BROWSER =
  "This browser has no Dutch voice. Try Chrome or Edge, or the Vuurtoren desktop app.";

/** Whether it is known now, without waiting, that there is no Dutch voice. */
export function noVoiceNow(): boolean {
  const s = synth();
  return !s || (waitedFor.has(s) && dutchVoice() === null);
}

/** What was found out before, or true when there is a Dutch voice now. */
export const voiceNow = (found: boolean | undefined): boolean | undefined =>
  dutchVoice() !== null || found;

/**
 * Is a Dutch voice installed? Undefined while the check runs. A yes holds for the session. A voice
 * can come later, so a no is checked again by the next screen and when the voices of the device change.
 */
export function useDutchVoice(): boolean | undefined {
  const client = useQueryClient();
  useEffect(() => {
    const s = synth();
    const changed = () => void client.invalidateQueries({ queryKey: ["dutch-voice"] });
    s?.addEventListener?.("voiceschanged", changed);
    return () => s?.removeEventListener?.("voiceschanged", changed);
  }, [client]);
  const { data } = useQuery({
    queryKey: ["dutch-voice"],
    queryFn: () => dutchVoiceAvailable(),
    staleTime: (q) => (q.state.data ? Infinity : 0),
  });
  return voiceNow(data);
}

/** Speak `text` in Dutch, cancelling anything still playing. No-op without a voice. */
export function speakDutch(text: string, rate = 0.9): void {
  const s = synth();
  const voice = dutchVoice();
  if (!s || !voice || !text) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = rate;
  s.speak(u);
}
