/** The menu of the word list (Task 16). */
import type { FunctionComponent } from "react";
import type { WordColumns, WordRow } from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";

export const WordMenu: FunctionComponent<
  WordsPageProps & {
    rows: WordRow[];
    columns: WordColumns;
    onColumns: (columns: WordColumns) => void;
    onSelectAll: () => void;
  }
> = () => {
  return null;
};
