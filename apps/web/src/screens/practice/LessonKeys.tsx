import { Fragment, useId } from "react";
import { SectionHead } from "@app/ui";

const KEYS: { keys: string[]; between?: string; does: string }[] = [
  { keys: ["1", "9"], between: "–", does: "pick an answer or a tile" },
  { keys: ["D", "H"], between: ", ", does: "de or het" },
  { keys: ["Enter"], does: "check, then go on" },
  { keys: ["Space"], does: "hear the Dutch again" },
  { keys: ["?"], does: "a hint for the tiles" },
  { keys: ["⌫"], does: "take back the last tile" },
  { keys: ["Esc"], does: "stop the lesson" },
];

/** The keys of a lesson, on a computer. */
export function LessonKeys() {
  const id = useId();
  return (
    <section className="pr-keys" aria-labelledby={id}>
      <SectionHead title="Keys in a lesson" id={id} />
      <dl>
        {KEYS.map(({ keys, between, does }) => (
          <div key={does}>
            <dt>
              {keys.map((key, i) => (
                <Fragment key={key}>
                  {i ? between : null}
                  <kbd className="ex-key">{key}</kbd>
                </Fragment>
              ))}
            </dt>
            <dd>{does}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
