/**
 * Play buttons for words and sentences: `useSay()` plays a clip (or the system voice) at the
 * speed from Settings and says which item is playing, for `PlayButton`'s pulse.
 */
import { useQuery } from "@tanstack/react-query";
import { Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, useToast, usePlayName } from "@app/ui";
import { useServices } from "../services/context.js";
import type { Settings } from "../services/types.js";
import { dutchVoiceAvailable } from "../practice/speech.js";
import { useFeel } from "../practice/feel.js";
import { type PlayerDeps, type Saying, browserPlayer, claimSay, say, stopSaying } from "./play.js";
import "./audio.css";

export function useSay(player?: PlayerDeps) {
  const services = useServices();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const deps = useMemo(
    () => player ?? browserPlayer((id) => services.audioClip(id)),
    [player, services],
  );
  const [playing, setPlaying] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopSaying();
    };
  }, []);
  const rate = settings.data?.audioRate ?? 1;
  const play = useCallback(
    /**
     * `slower` below 1 plays it slower than the Settings speed (Practice's snail). `turn` is
     * from `claimSay()`, taken when the request was made, if that was before this call.
     */
    async (key: string, what: Saying, slower = 1, turn?: number) => {
      setPlaying(key);
      try {
        return await say(what, rate * slower, deps, turn ?? claimSay());
      } finally {
        if (alive.current) setPlaying((p) => (p === key ? null : p));
      }
    },
    [rate, deps],
  );
  return { play, playing, settings: settings.data as Settings | undefined };
}

/**
 * Whether there is anything to play for `what`: its recording (fetched once and kept, so the
 * play itself is instant) or a Dutch system voice. Undefined while it checks.
 */
function useCanSay(
  key: string | null,
  what: () => Promise<Saying | null> | Saying | null,
): boolean | undefined {
  const services = useServices();
  return useQuery({
    queryKey: ["can-say", key],
    enabled: key !== null,
    staleTime: Infinity,
    queryFn: async () => {
      const w = await what();
      if (!w) return false;
      if (w.clip && (await services.audioClip(w.clip).catch(() => null))) return true;
      return !!w.text && (await dutchVoiceAvailable());
    },
  }).data;
}

/**
 * An icon button that plays something; pulses while it plays. With `check`, it finds out first
 * whether there is anything to play: when there is not, the speaker shows crossed out in the muted ink,
 * and every tap says why.
 */
export function PlayButton({
  label,
  word,
  playing,
  onPlay,
  size = "sm",
  check,
  autoPlay,
  isNew,
}: (
  | {
      /** The Dutch word it plays: the button is named "Play {word}". */
      word: string;
      /** The hint on hover, when it says more than the name. */
      label?: string;
    }
  | { word?: undefined; label: string }
) & {
  playing: boolean;
  onPlay: () => void;
  size?: "sm" | "md";
  check?: { key: string; what: () => Promise<Saying | null> | Saying | null };
  /**
   * Play once by itself whenever this changes (a new card), when Settings → Cards and new words →
   * Practice says to say the word when a card opens.
   */
  autoPlay?: string;
  /** False once `autoPlay` was said, for buttons that show the same word: it is said once. */
  isNew?: ((key: string) => boolean) | undefined;
}) {
  const name = usePlayName(word);
  const toast = useToast();
  const available = useCanSay(check?.key ?? null, check?.what ?? (() => null));
  const silent = check !== undefined && available === false;
  const feel = useFeel();
  const played = useRef<string | null>(null);
  const latestPlay = useRef(onPlay);
  useLayoutEffect(() => {
    latestPlay.current = onPlay;
  });
  useEffect(() => {
    if (!autoPlay || !feel.sayOnCard || played.current === autoPlay) return;
    // Wait for the check to say there is something to play.
    if (check !== undefined && available !== true) return;
    played.current = autoPlay;
    if (isNew?.(autoPlay) ?? true) latestPlay.current();
  }, [autoPlay, feel.sayOnCard, available, check, isNew]);
  return (
    <Button
      variant="ghost"
      size={size}
      icon
      className={silent ? "play-btn play-btn--none" : "play-btn"}
      aria-label={silent ? "No recording" : label}
      {...(silent ? {} : name.props)}
      title={silent ? "No recording" : (label ?? `Play ${word}`)}
      data-playing={playing || undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (silent) {
          toast(
            "No recording",
            "It has no recording, and this device has no Dutch voice to read it aloud.",
          );
          return;
        }
        onPlay();
      }}
    >
      {silent ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
      {name.parts}
    </Button>
  );
}
