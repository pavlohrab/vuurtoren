import { useState } from "react";
import { readLocal } from "../../storage/local.js";

/** Set when the last answer of today() had no list because the words are in Anki. */
export const NONE_KEY = "vuurtoren.today.none";

/** Whether the last visit found no list, read once, so it holds before the first paint. */
export function useHadNoList(): boolean {
  const [had] = useState(() => readLocal(NONE_KEY) === "1");
  return had;
}
