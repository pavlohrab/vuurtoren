/** Settings → Reading: help while you read, the voice and the downloads. */
import { useQuery } from "@tanstack/react-query";
import { Button, Select, Skeleton, Slider } from "@app/ui";
import { useServices } from "../../services/context.js";
import { startTour } from "../../shell/Tour.js";
import { useGoUp } from "../../shell/UpLink.js";
import { ENGLISH_VISIBILITY, type ReaderPrefs, useReaderPrefs } from "../reader/readerPrefs.js";
import { useAIReady } from "../StoryForm.js";
import { DictionaryPack } from "./DictionaryPack.js";
import { RecordingsPack, VoiceTest } from "./RecordingsPack.js";
import { SavedNote } from "./SavedNote.js";
import { useSettingsDraft } from "./useSettingsDraft.js";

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

const NEW_WORD_OPTIONS = [
  { value: "auto", label: "Auto (adapts to how you read)" },
  ...[0, 1, 2, 3, 4, 5, 6, 8].map((n) => ({ value: String(n), label: String(n) })),
];

export function ReadingPage() {
  const goUp = useGoUp();
  const services = useServices();
  const { form, set, save } = useSettingsDraft();
  const aiReady = useAIReady();
  // Per device, shared with the reader's Aa menu.
  const [prefs, setPrefs] = useReaderPrefs();
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
  });
  if (!form) return <Skeleton style={{ height: 160 }} />;
  return (
    <div className="stack settings-stack">
      <SavedNote status={save.status} error={save.error} />
      <div className="settings-field">
        <span className="k-label">The tour</span>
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
      </div>
      <div data-setting="help" className="settings-field">
        <span className="k-label" id="help-dial">
          Help while reading
        </span>
        <Slider
          aria-label="Help while reading"
          value={Math.round(form.help * 100)}
          onValueChange={(v) => set({ help: v / 100 })}
        />
        <p className="k-hint">
          In Gloss mode, English shows below the words you may not know. Move the slider left to
          show it only for new words, or right to show it for most words.
        </p>
      </div>
      <div data-setting="newWords" style={{ maxWidth: 320 }}>
        <Select
          label="New words to learn per 150 words"
          value={String(form.newWords)}
          options={NEW_WORD_OPTIONS}
          onValueChange={(v) => set({ newWords: v === "auto" ? "auto" : Number(v) })}
        />
      </div>
      <div data-setting="english" style={{ maxWidth: 320 }}>
        <Select
          label="English under sentences"
          value={prefs.english}
          options={ENGLISH_VISIBILITY.map((v) => ({ value: v, label: ENGLISH_LABEL[v] }))}
          onValueChange={(v) =>
            setPrefs({ english: ENGLISH_VISIBILITY.find((x) => x === v) ?? "always" })
          }
        />
        <p className="k-hint">Hard sentences are ones where you know less than 85% of the words.</p>
      </div>
      <label data-setting="glossClozes" className="settings-check">
        <input
          type="checkbox"
          checked={form.glossClozes}
          onChange={(e) => set({ glossClozes: e.target.checked })}
        />
        <span>
          Fill-in blanks while you read
          <small>In Gloss mode, a few known words become blanks for you to fill in.</small>
        </span>
      </label>
      <label data-setting="clozeMeaning" className="settings-check">
        <input
          type="checkbox"
          checked={prefs.clozeMeaning}
          onChange={(e) => setPrefs({ clozeMeaning: e.target.checked })}
        />
        <span>
          Show the meaning above blanks
          <small>
            In Cloze mode, the English of each missing word shows above its blank. This is saved on
            this device.
          </small>
        </span>
      </label>
      <label data-setting="grammarMarks" className="settings-check">
        <input
          type="checkbox"
          checked={form.grammarMarks}
          onChange={(e) => set({ grammarMarks: e.target.checked })}
        />
        <span>
          Grammar marks
          <small>A thin line beside sentences with grammar worth noticing at your level.</small>
        </span>
      </label>
      {aiReady ? (
        <label data-setting="translationSource" className="settings-check">
          <input
            type="checkbox"
            checked={form.translationSource === "ai"}
            onChange={(e) => set({ translationSource: e.target.checked ? "ai" : "offline" })}
          />
          <span>
            English from AI
            <small>
              Texts you add from now on get their English from your AI provider. Each sentence is
              sent once with your own key, so this may cost you money.
            </small>
          </span>
        </label>
      ) : null}
      {/* The daily story and news are in Dutch only. */}
      {profile.data?.lang === "nl" ? (
        <label data-setting="daily" className="settings-check">
          <input
            type="checkbox"
            checked={prefs.daily}
            onChange={(e) => setPrefs({ daily: e.target.checked })}
          />
          <span>
            Daily story and news
            <small>Saved on this device.</small>
          </span>
        </label>
      ) : null}
      <h3 className="settings-h3">Voice</h3>
      <p className="k-hint" style={{ margin: 0 }}>
        Choose the voice of the recordings.
      </p>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div data-setting="voice" style={{ minWidth: 160 }}>
          <Select
            label="Recordings"
            value={form.voice}
            options={[
              { value: "female", label: "Female" },
              { value: "male", label: "Male" },
            ]}
            onValueChange={(v) => set({ voice: v === "male" ? "male" : "female" })}
          />
        </div>
        <div data-setting="audioRate" style={{ minWidth: 160 }}>
          <Select
            label="Speed"
            value={String(form.audioRate)}
            options={AUDIO_RATES.map((r) => ({ value: String(r), label: `${r}×` }))}
            onValueChange={(v) => set({ audioRate: audioRateOf(v) })}
          />
        </div>
      </div>
      <VoiceTest rate={form.audioRate} />
      {/* The phone's downloads, together and easy to find: the dictionary, then the recordings. */}
      <DictionaryPack />
      <RecordingsPack />
      <label data-setting="autoplayWord" className="settings-check">
        <input
          type="checkbox"
          checked={form.autoplayWord}
          onChange={(e) => set({ autoplayWord: e.target.checked })}
        />
        <span>
          Say the word when a card shows
          <small>
            Common words have a recording; other words use your device&rsquo;s Dutch voice.
          </small>
        </span>
      </label>
      <label data-setting="autoplaySentence" className="settings-check">
        <input
          type="checkbox"
          checked={form.autoplaySentence}
          onChange={(e) => set({ autoplaySentence: e.target.checked })}
        />
        <span>
          Then say its sentence
          <small>
            After the word, with a short pause. Press R during review to hear the word again.
          </small>
        </span>
      </label>
    </div>
  );
}
