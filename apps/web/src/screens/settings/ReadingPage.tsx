/** Settings → Reading: help while you read, the voice and the downloads. */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, SectionHead, Select, SettingRow, Skeleton, Slider } from "@app/ui";
import { useServices } from "../../services/context.js";
import { startTour } from "../../shell/Tour.js";
import { useGoUp } from "../../shell/UpLink.js";
import { ENGLISH_VISIBILITY, type ReaderPrefs, useReaderPrefs } from "../reader/readerPrefs.js";
import { useAIReady } from "../StoryForm.js";
import { DictionaryPack } from "./DictionaryPack.js";
import { RecordingsPack, VoiceTest } from "./RecordingsPack.js";
import { SavedNote } from "./SavedNote.js";
import { Segment } from "./Segment.js";
import { SwitchRow, useOwnSaves } from "./ownSaves.js";
import { useAutosave } from "./useAutosave.js";
import { ownVoice } from "./ownVoice.js";

/** Voice speeds, slowest first: 1 is normal, the same pace for the recordings and every voice. */
const AUDIO_RATES = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] as const;

function audioRateOf(v: string): number {
  const n = Number(v);
  return AUDIO_RATES.find((r) => r === n) ?? 1;
}

const ENGLISH_LABEL: Record<ReaderPrefs["english"], string> = {
  always: "Always",
  hard: "Hard sentences",
  tap: "Tap to show",
};

const VOICES = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
] as const;

const NEW_WORD_OPTIONS = [
  { value: "auto", label: "Auto" },
  ...[0, 1, 2, 3, 4, 5, 6, 8].map((n) => ({ value: String(n), label: String(n) })),
];

export function ReadingPage() {
  const goUp = useGoUp();
  const services = useServices();
  const { form, set, save } = useOwnSaves();
  const aiReady = useAIReady();
  // One save when the slider rests: each step of a drag would be an event in the data.
  const [help, setHelp] = useState<number | null>(null);
  useAutosave(help, async (value) => {
    await set({ help: value });
    setHelp((h) => (h === value ? null : h));
  });
  // Per device, shared with the reader's Aa menu.
  const [prefs, setPrefs] = useReaderPrefs();
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
  });
  if (!form) return <Skeleton style={{ height: 160 }} />;
  return (
    <div className="stack settings-stack settings-reading">
      <SavedNote status={save.status} error={save.error} />
      <div>
        <div data-setting="help">
          <SettingRow
            label="Help while reading"
            line="In Gloss mode, English shows below the words you may not know. Move the slider left to show it only for new words, or right to show it for most words."
            control={
              <div className="settings-dial">
                <Slider
                  aria-label="Help while reading"
                  value={Math.round((help ?? form.help) * 100)}
                  onValueChange={(v) => setHelp(v / 100)}
                />
              </div>
            }
          />
        </div>
        <div data-setting="newWords">
          <SettingRow
            label={<span id="new-words">New words to learn per 150 words</span>}
            line="Auto adapts to how you read. You can also choose a number from 0 to 8."
            control={
              <Select
                aria-labelledby="new-words"
                value={String(form.newWords)}
                options={NEW_WORD_OPTIONS}
                onValueChange={(v) => void set({ newWords: v === "auto" ? "auto" : Number(v) })}
              />
            }
          />
        </div>
        <div data-setting="grammarMarks">
          <SwitchRow
            id="grammar-marks"
            label="Grammar marks"
            line="A thin line beside sentences with grammar worth noticing at your level."
            checked={form.grammarMarks}
            onChange={(on) => void set({ grammarMarks: on })}
          />
        </div>
        <div data-setting="english">
          <SettingRow
            label={<span id="english-under">English under sentences</span>}
            line="Hard sentences are ones where you know less than 85% of the words."
            control={
              <Segment
                aria-labelledby="english-under"
                options={ENGLISH_VISIBILITY.map((v) => ({ value: v, label: ENGLISH_LABEL[v] }))}
                value={prefs.english}
                onValueChange={(english) => setPrefs({ english })}
              />
            }
          />
        </div>
        {aiReady ? (
          <div data-setting="translationSource">
            <SwitchRow
              id="english-from-ai"
              label="English from AI"
              line="Texts you add from now on get their English from your AI provider. Each sentence is sent once with your own key, so this may cost you money."
              checked={form.translationSource === "ai"}
              onChange={(on) => void set({ translationSource: on ? "ai" : "offline" })}
            />
          </div>
        ) : null}
        <div data-setting="glossClozes">
          <SwitchRow
            id="gloss-clozes"
            label="Fill-in blanks while you read"
            line="In Gloss mode, a few known words become blanks for you to fill in."
            checked={form.glossClozes}
            onChange={(on) => void set({ glossClozes: on })}
          />
        </div>
        <div data-setting="clozeMeaning">
          <SwitchRow
            id="cloze-meaning"
            label="English above a blank"
            checked={prefs.clozeMeaning}
            onChange={(clozeMeaning) => setPrefs({ clozeMeaning })}
          />
        </div>
        {/* The daily story and news are in Dutch only. */}
        {profile.data?.lang === "nl" ? (
          <div data-setting="daily">
            <SwitchRow
              id="daily"
              label="Daily story and news"
              line="You get a new story and the news in easy Dutch every day. Today shows the ones you can read well, and the others are in Library. This choice is only for this device."
              checked={prefs.daily}
              onChange={(daily) => setPrefs({ daily })}
            />
          </div>
        ) : null}
      </div>
      <section aria-labelledby="voice-h">
        <SectionHead id="voice-h" title="Voice" />
        <p className="k-setting-line">Recordings, or {ownVoice()} for rare words.</p>
        <div data-setting="voice">
          <SettingRow
            label={<span id="voice-name">Recordings</span>}
            control={
              <Segment
                aria-labelledby="voice-name"
                options={VOICES}
                value={form.voice}
                onValueChange={(voice) => void set({ voice })}
              />
            }
          />
        </div>
        <div data-setting="audioRate">
          <SettingRow
            label={<span id="speed-name">Speed</span>}
            control={
              <Select
                aria-labelledby="speed-name"
                value={String(form.audioRate)}
                options={AUDIO_RATES.map((r) => ({ value: String(r), label: `${r}×` }))}
                onValueChange={(v) => void set({ audioRate: audioRateOf(v) })}
              />
            }
          />
        </div>
        <VoiceTest rate={form.audioRate} />
      </section>
      {/* The phone's downloads, together: the dictionary, then the recordings. */}
      <section className="settings-downloads" aria-labelledby="downloads-h">
        <SectionHead id="downloads-h" title="Dictionary" />
        <DictionaryPack />
        <RecordingsPack />
      </section>
      <section aria-labelledby="tour-h">
        <SectionHead id="tour-h" title="The tour" />
        <p className="k-setting-line">The tour shows the reader in five steps.</p>
        <div className="row">
          <Button
            onClick={() => {
              startTour();
              // Up a level: Today slides in from the left.
              goUp("/");
            }}
          >
            Show the tour
          </Button>
        </div>
      </section>
    </div>
  );
}
