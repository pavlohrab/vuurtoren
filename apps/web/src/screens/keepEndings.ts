/**
 * A browser may break a line after any hyphen, so "-e" could lose its "e" to the next line. A word
 * joiner (no width, not read aloud) after a hyphen that starts an ending keeps the two together.
 */
export const keepEndings = (text: string) =>
  text.replace(/(?<![\p{L}\p{N}\u2060-])-(?=\p{L})/gu, "-\u2060");
