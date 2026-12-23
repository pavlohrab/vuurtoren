/** The list of the words (Task 15). */
import type { FunctionComponent } from "react";
import type { WordColumns, WordRow } from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";

export const WordList: FunctionComponent<
  WordsPageProps & {
    columns: WordColumns;
    selected: ReadonlySet<string> | null;
    onSelect: (key: string, on: boolean) => void;
    onOpen: (key: string) => void;
    onRows: (rows: WordRow[]) => void;
  }
> = () => {
  return (
    <section aria-labelledby="wp-list-h">
      <h2 id="wp-list-h" className="wp-h">
        All words
      </h2>
    </section>
  );
};
