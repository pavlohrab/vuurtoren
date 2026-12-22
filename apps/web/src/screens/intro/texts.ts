/** Every word of the intro. The names on the map are part of its drawing, in art.ts. */

/** The text of each step. "2b" is the one after the lamp. */
export const INTRO_TEXTS = {
  1: "The lighthouses on the Dutch coast have gone dark.",
  2: "You arrived at the closest one.",
  "2b": "Vuurtoren helps you learn Dutch by reading. When you finish a story, the lamp stays on for the rest of the day.",
  3: "There are four lighthouses between A1 and B2, and you light them as you learn.",
} as const;

/** The Dutch sentence in the light, word by word, with the English under it. */
export const INTRO_WORDS = [
  ["Het", ""],
  ["licht", "light"],
  ["gaat", "goes"],
  ["aan.", "on"],
] as const;
/** The same sentence for a screen reader, after the text of "2b". */
export const INTRO_SENTENCE = { nl: "Het licht gaat aan.", en: "The light goes on." } as const;

export const INTRO_NAME = { nl: "Vuurtoren", en: "lighthouse" } as const;
export const INTRO_BUTTONS = {
  next: "Next",
  lamp: "Light the lamp",
  start: "Start",
  skip: "Skip",
  /** The name of Skip for a screen reader. */
  skipName: "Skip the story",
} as const;
