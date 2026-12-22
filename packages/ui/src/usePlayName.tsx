import { useId } from "react";

/**
 * Names a play button by the Dutch it plays ("Play de buurman"): `props` go on the button and
 * `parts` inside it. The word is marked as Dutch, so a screen reader says it as Dutch. The parts
 * carry their text as labels, so the page does not hold the word a second time.
 */
export function usePlayName(word: string | undefined) {
  const id = useId();
  if (!word) return { props: {}, parts: null };
  return {
    props: { "aria-labelledby": `${id}play ${id}word` },
    parts: (
      <>
        <span id={`${id}play`} role="img" aria-label="Play" hidden />
        <span id={`${id}word`} role="img" aria-label={word} lang="nl" hidden />
      </>
    ),
  };
}
