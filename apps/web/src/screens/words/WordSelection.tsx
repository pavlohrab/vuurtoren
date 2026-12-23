/** The bar of the chosen words (Task 16). */
import type { FunctionComponent, ReactNode } from "react";
import type { WordRow } from "./wordsList.js";

export const WordSelection: FunctionComponent<{
  rows: WordRow[];
  selected: ReadonlySet<string>;
  onDone: () => void;
  extra?: ReactNode;
}> = () => {
  return null;
};
