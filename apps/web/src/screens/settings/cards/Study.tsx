/** Cards and new words: where the cards are, and what you study in a day. */
import { LESSON_SIZE, LESSON_SIZES } from "@app/core";
import { useQuery } from "@tanstack/react-query";
import { SettingRow, Switch } from "@app/ui";
import { useServices } from "../../../services/context.js";
import { lessonSizeOf } from "../../../services/todayInput.js";
import { useListCountsRead } from "../../words/useWordRows.js";
import { MinutesPerDay } from "../MinutesPerDay.js";
import { SwitchRow, useOwnSaves } from "../ownSaves.js";
import { SavedNote } from "../SavedNote.js";
import { Segment } from "../Segment.js";

const number = new Intl.NumberFormat("en");
const counted = (n: number, one: string, many: string) =>
  `${number.format(n)} ${n === 1 ? one : many}`;

/** The first lines of the page, for words in Vuurtoren. */
export function CardsCount() {
  const services = useServices();
  const decks = useQuery({ queryKey: ["review", "decks"], queryFn: () => services.nativeDecks() });
  // Counted as Words and Progress count them: a word can be known by its answers too.
  const { counts: words, failed: uncounted } = useListCountsRead();
  // What the day gets, as Words, Today and Review count it. The decks can have more that is due.
  const today = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
  });
  const due = today.data ? today.data.due + (today.data.waiting ?? 0) : 0;
  const line = (known: number, learning: number, cards: number) =>
    `You know ${counted(known, "word", "words")} and are learning ${number.format(learning)}. ${counted(cards, "card is", "cards are")} due today.`;
  return (
    <div className="cards-count">
      <h2>Your cards are in Vuurtoren</h2>
      {decks.data && !decks.data.length ? (
        <p>No cards yet. Add words while you read, or import a deck.</p>
      ) : decks.data && words && today.data ? (
        <p>{line(words.known, words.learning, due)}</p>
      ) : decks.isError || today.isError || uncounted ? null : (
        <p style={{ visibility: "hidden" }}>{line(0, 0, 0)}</p>
      )}
    </div>
  );
}

/** What went wrong with a save, under its row. */
const failed = (save: ReturnType<typeof useOwnSaves>["save"]) =>
  save.status === "error" ? <SavedNote status="error" error={save.error} /> : null;

/** While the settings are being read, a row keeps its room, unseen. */
const unread = { visibility: "hidden" } as const;

export function DaysInARow() {
  const { form, pending, set, save } = useOwnSaves();
  if (!form && !pending) return null;
  return (
    <div data-setting="daysInARow" style={form ? undefined : unread}>
      <SettingRow
        htmlFor="days-in-a-row"
        label="Days in a row"
        line="Progress shows how many days in a row you studied. When this is off, it shows the days that counted this month."
        control={
          <Switch
            id="days-in-a-row"
            aria-describedby="days-in-a-row-line"
            checked={form?.daysInARow ?? false}
            onCheckedChange={(daysInARow) => void set({ daysInARow })}
          />
        }
      />
      {failed(save)}
    </div>
  );
}

const SIZE_OPTIONS = LESSON_SIZES.map((n) => ({ value: String(n), label: String(n) }));

function LessonSize() {
  const { form, pending, set, save } = useOwnSaves();
  if (!form && !pending) return null;
  return (
    <div data-setting="lessonSize" style={form ? undefined : unread}>
      <SettingRow
        label={<span id="lesson-size">Lesson size</span>}
        control={
          <Segment
            aria-labelledby="lesson-size"
            options={SIZE_OPTIONS}
            value={String(form ? lessonSizeOf(form) : LESSON_SIZE)}
            onValueChange={(v) => {
              const size = LESSON_SIZES.find((n) => String(n) === v);
              if (size) void set({ lessonSize: size });
            }}
          />
        }
      />
      {failed(save)}
    </div>
  );
}

function MixRounds() {
  const { form, pending, set, save } = useOwnSaves();
  if (!form && !pending) return null;
  return (
    <div data-setting="mixRounds" style={form ? undefined : unread}>
      <SwitchRow
        id="mix-rounds"
        label="Mix flashcards and exercises"
        line="After about 20 flashcards you do a few exercises, and then the next flashcards."
        checked={form?.mixRounds ?? false}
        onChange={(mixRounds) => void set({ mixRounds })}
      />
      {failed(save)}
    </div>
  );
}

export function Study() {
  return (
    <>
      <MinutesPerDay />
      <DaysInARow />
      <LessonSize />
      <MixRounds />
    </>
  );
}
