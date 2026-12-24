/** Cards and new words → Advanced, with words in Anki: where AnkiConnect listens, and its key. */
import { Input, Skeleton } from "@app/ui";
import { useIsComputer } from "../../../shell/isComputer.js";
import { Fold } from "../Fold.js";
import { SavedNote } from "../SavedNote.js";
import { useSettingsDraft } from "../useSettingsDraft.js";

export function AnkiAdvanced() {
  return (
    <Fold id="advanced" label="Advanced" hint="AnkiConnect address and key">
      <AnkiFields />
    </Fold>
  );
}

/** Also under a move to Anki that failed: with words in Vuurtoren nothing else has them. */
export function AnkiFields() {
  const { form, set, save } = useSettingsDraft();
  const here = useIsComputer(false) ? "this" : "your";
  return (
    <>
      {form ? (
        <div className="stack settings-stack">
          <SavedNote status={save.status} error={save.error} />
          <div data-setting="ankiUrl">
            <Input
              label="AnkiConnect address"
              value={form.ankiUrl}
              hint={`Where Anki listens on ${here} computer (the AnkiConnect add-on).`}
              onChange={(e) => set({ ankiUrl: e.target.value })}
            />
          </div>
          <div data-setting="ankiKey">
            <Input
              label="AnkiConnect key"
              type="password"
              autoComplete="off"
              value={form.ankiKey ?? ""}
              hint="Only if you set a key in the AnkiConnect add-on."
              // Named and empty, so the stored key is taken away.
              onChange={(e) => set({ ankiKey: e.target.value })}
            />
          </div>
        </div>
      ) : (
        <Skeleton style={{ height: 120 }} />
      )}
    </>
  );
}
