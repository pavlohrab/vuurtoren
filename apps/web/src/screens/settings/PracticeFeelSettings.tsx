/**
 * Settings → Cards and new words → Sound and movement. The two card switches are saved with the
 * settings; the others are remembered on this device, all on by default except the buzz.
 */
import { useState } from "react";
import { SectionHead } from "@app/ui";
import { type PracticeFeel, play, readFeel, writeFeel } from "../../practice/feel.js";
import { SavedNote } from "./SavedNote.js";
import { SwitchRow, useOwnSaves } from "./ownSaves.js";
import { ownVoice } from "./ownVoice.js";
import { useWordsPlace } from "./useWordsPlace.js";

/** A mouse or a trackpad: a computer, with keys to press. Without one, a phone. */
const COMPUTER = "(hover: hover) and (pointer: fine)";

export function PracticeFeelSettings() {
  const [feel, setFeel] = useState(readFeel);
  const { form, set, save } = useOwnSaves();
  const place = useWordsPlace();
  const computer = window.matchMedia?.(COMPUTER).matches ?? false;
  const row = (key: keyof PracticeFeel, label: string, line?: string) => (
    <SwitchRow
      id={`feel-${key}`}
      label={label}
      line={line}
      checked={feel[key]}
      onChange={(on) => {
        const next = { ...feel, [key]: on };
        setFeel(next);
        writeFeel(next);
        if (key === "sounds" && on) play("right", next);
      }}
    />
  );
  return (
    <section aria-labelledby="practice-feel-h">
      <SectionHead id="practice-feel-h" title="Sound and movement" />
      {save.status === "error" ? <SavedNote status="error" error={save.error} /> : null}
      {row(
        "sayDutch",
        "Say Dutch words and sentences by themselves",
        "In a lesson, you hear the Dutch without pressing the speaker.",
      )}
      {place === "vuurtoren" && form ? (
        <>
          <div data-setting="autoplayWord">
            <SwitchRow
              id="autoplay-word"
              label={<span id="autoplay-word-name">Say the word when a card shows</span>}
              line={`Common words have a recording. Other words use ${ownVoice()}.`}
              checked={form.autoplayWord}
              onChange={(on) => void set({ autoplayWord: on })}
            />
          </div>
          <div data-setting="autoplaySentence">
            <SwitchRow
              id="autoplay-sentence"
              label="Then say its sentence"
              line="After the word, with a short pause."
              checked={form.autoplayWord && form.autoplaySentence}
              disabled={!form.autoplayWord}
              {...(form.autoplayWord ? {} : { why: "autoplay-word-name" })}
              onChange={(on) => void set({ autoplaySentence: on })}
            />
          </div>
        </>
      ) : null}
      {row("sounds", "Sounds", "You hear a short, quiet sound when you answer.")}
      {row("movement", "Movement", "Tiles fly and a wrong answer shakes.")}
      {row(
        "sayOnCard",
        "Say the word when its details open",
        "This works in the reader and in Words.",
      )}
      {computer
        ? row(
            "keysForAnswers",
            "Keys for answers",
            "The number keys, Enter, Space and Z answer in a lesson and in Review.",
          )
        : row("vibrate", "Buzz on a wrong answer")}
    </section>
  );
}
