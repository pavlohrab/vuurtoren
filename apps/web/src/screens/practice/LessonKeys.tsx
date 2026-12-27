import { Fragment, useId } from "react";
import { SectionHead } from "@app/ui";

type Key = { keys: string[]; between?: string; does: string };

const KEYS: Key[] = [
  { keys: ["1", "9"], between: "–", does: "pick an answer or a tile" },
  { keys: ["D", "H"], between: ", ", does: "de or het" },
  { keys: ["Enter"], does: "check, then go on" },
  { keys: ["Space"], does: "hear the Dutch again" },
  { keys: ["?"], does: "a hint for the tiles" },
  { keys: ["⌫"], does: "take back the last tile" },
  { keys: ["Esc"], does: "stop the lesson" },
];

/** Space does something else than in a lesson (Review.tsx). */
const FLASHCARD_KEYS: Key[] = [
  { keys: ["Space"], does: "show the answer, then Good" },
  { keys: ["R"], does: "say the word again" },
];

function KeyList({ title, keys }: { title: string; keys: Key[] }) {
  const id = useId();
  return (
    <section className="pr-keys" aria-labelledby={id}>
      <SectionHead title={title} id={id} />
      <dl>
        {keys.map(({ keys, between, does }) => (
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

/** The keys of a lesson and of the flashcards, on a computer. */
export function LessonKeys() {
  return (
    <>
      <KeyList title="Keys in a lesson" keys={KEYS} />
      <KeyList title="Keys on a flashcard" keys={FLASHCARD_KEYS} />
    </>
  );
}
