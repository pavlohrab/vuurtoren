/** Cards and new words: where the cards are, and what you study in a day. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingRow, Switch } from "@app/ui";
import { useServices } from "../../../services/context.js";
import { lessonSizeOf } from "../../../services/todayInput.js";
import type { Settings } from "../../../services/types.js";
import { MinutesPerDay } from "../MinutesPerDay.js";
import { SavedNote } from "../SavedNote.js";
import { Segment } from "../Segment.js";

const number = new Intl.NumberFormat("en");
const counted = (n: number, one: string, many: string) =>
  `${number.format(n)} ${n === 1 ? one : many}`;

/** The first lines of the page, for words in Vuurtoren. */
export function CardsCount() {
  const services = useServices();
  const decks = useQuery({ queryKey: ["review", "decks"], queryFn: () => services.nativeDecks() });
  const words = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const due = decks.data?.reduce((n, d) => n + d.due, 0) ?? 0;
  return (
    <div className="cards-count">
      <h2>Your cards are in Vuurtoren</h2>
      {decks.data && !decks.data.length ? (
        <p>No cards yet. Add words while you read, or import a deck.</p>
      ) : decks.data && words.data ? (
        <p>
          You know {counted(words.data.known, "word", "words")} and are learning{" "}
          {number.format(words.data.learning)}. {counted(due, "card is", "cards are")} due today.
        </p>
      ) : null}
    </div>
  );
}

/**
 * One setting that is saved the moment it is chosen. While it is on its way the choice shows;
 * after a save that failed, the saved value does, with what went wrong.
 */
function useChoice<K extends "daysInARow" | "lessonSize">(key: K) {
  const services = useServices();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const save = useMutation({
    mutationFn: (value: Settings[K]) => services.saveSettings({ [key]: value }),
    onSettled: () =>
      Promise.all(
        ["settings", "today", "review"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      ),
  });
  return {
    settings: settings.data,
    chosen: save.isPending ? save.variables : undefined,
    choose: save.mutate,
    failed: save.isError ? <SavedNote status="error" error={save.error} /> : null,
  };
}

export function DaysInARow() {
  const { settings, chosen, choose, failed } = useChoice("daysInARow");
  if (!settings) return null;
  return (
    <div data-setting="daysInARow">
      <SettingRow
        htmlFor="days-in-a-row"
        label="Days in a row"
        line="Progress shows how many days in a row you studied. When this is off, it shows the days that counted this month."
        control={
          <Switch
            id="days-in-a-row"
            aria-describedby="days-in-a-row-line"
            checked={chosen ?? settings.daysInARow}
            onCheckedChange={choose}
          />
        }
      />
      {failed}
    </div>
  );
}

const SIZES = [5, 10, 15, 20] as const;
const SIZE_OPTIONS = SIZES.map((n) => ({ value: String(n), label: String(n) }));

function LessonSize() {
  const { settings, chosen, choose, failed } = useChoice("lessonSize");
  if (!settings) return null;
  return (
    <div data-setting="lessonSize">
      <SettingRow
        label={<span id="lesson-size">Lesson size</span>}
        control={
          <Segment
            aria-labelledby="lesson-size"
            options={SIZE_OPTIONS}
            value={String(chosen ?? lessonSizeOf(settings))}
            onValueChange={(v) => {
              const size = SIZES.find((n) => String(n) === v);
              if (size) choose(size);
            }}
          />
        }
      />
      {failed}
    </div>
  );
}

export function Study() {
  return (
    <>
      <MinutesPerDay />
      <DaysInARow />
      <LessonSize />
    </>
  );
}
