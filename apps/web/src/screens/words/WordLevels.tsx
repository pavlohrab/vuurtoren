/** The levels and the texts, and the row Check your level (Task 17). */
import type { FunctionComponent } from "react";
import type { WordsPageProps } from "./WordsPage.js";

export const WordLevels: FunctionComponent<WordsPageProps & { as: "folds" | "column" }> = () => {
  return (
    <section aria-labelledby="wp-levels-h">
      <h2 id="wp-levels-h" className="wp-h">
        Levels
      </h2>
    </section>
  );
};

/** The row over the list. */
export const CheckLevel: FunctionComponent<WordsPageProps> = () => {
  return (
    <section aria-labelledby="wp-check-h">
      <h2 id="wp-check-h" className="wp-h">
        Check your level
      </h2>
    </section>
  );
};
