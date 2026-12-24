import type { PlacementBand } from "../../../services/profileTypes.js";
import { Checkbox, PageHead, Spinner } from "@app/ui";
import { StepForm } from "./StepForm.js";

/** Start fresh with words in Anki: tick what you know. */
export function Placement({
  bands,
  lang,
  known,
  setKnown,
  saving,
  onSave,
}: {
  bands: readonly PlacementBand[] | undefined;
  lang: string;
  known: ReadonlySet<string>;
  setKnown: (next: Set<string>) => void;
  saving: boolean;
  onSave: () => void;
}) {
  return (
    <StepForm
      label={`Continue${known.size ? ` with ${known.size} known` : ""}`}
      disabled={saving}
      onSubmit={onSave}
    >
      <PageHead
        title="Words you already know"
        line="Tick the words you know. No cards are made for them."
      />
      {bands ? (
        <div className="ob-bands">
          {bands.map((b) => (
            <section key={b.label} className="ob-band" aria-label={b.label}>
              <h2>{b.label}</h2>
              <div className="ob-words">
                {b.words.map((w) => (
                  <div key={w.key} className="ob-word">
                    <Checkbox
                      checked={known.has(w.key)}
                      onCheckedChange={(on) => {
                        const next = new Set(known);
                        if (on) next.add(w.key);
                        else next.delete(w.key);
                        setKnown(next);
                      }}
                    >
                      <span lang={lang}>{w.word}</span>
                      <span className="ob-word-gloss">{w.gloss}</span>
                    </Checkbox>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <Spinner label="Loading words" />
      )}
    </StepForm>
  );
}
