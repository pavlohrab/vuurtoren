/** The search field and the filters (Task 16). */
import type { FunctionComponent } from "react";
import type { WordCounts } from "./wordPiles.js";
import type { WordsPageProps } from "./WordsPage.js";

export const WordFilters: FunctionComponent<WordsPageProps & { counts?: WordCounts }> = () => {
  return (
    <section aria-labelledby="wp-filters-h">
      <h2 id="wp-filters-h" className="wp-h">
        Search your words
      </h2>
    </section>
  );
};
