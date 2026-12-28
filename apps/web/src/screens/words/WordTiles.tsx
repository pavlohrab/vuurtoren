/** Review, Learn new words and Words you met while reading: the tiles at the top of Words. */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { splitMeaningKey } from "@app/core";
import { starterLevelOf } from "@app/anki";
import { Slip } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { Slips } from "../../services/todayTypes.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { learnNewWords } from "../learnNewWords.js";
import { usePlace } from "../practice/usePlace.js";
import { usePracticeSlips } from "../practice/usePracticeSlips.js";

/** The tiles that `slips` gives. */
type Kind = "more" | "met";
const NAMES = { more: "Learn new words", met: "Words you met while reading" };
const isThere = (slips: Slips) => (["more", "met"] as const).filter((id) => slips[id]);

/** Which of them the last visit had. They keep their room while they are read. */
function useKept(name: string, usual: Kind[], now: Kind[] | undefined): Kind[] {
  const key = `vuurtoren.words.tiles.${name}`;
  const [kept] = useState(() => {
    const was = readLocal(key);
    return was === null ? usual : (["more", "met"] as const).filter((id) => was.includes(id));
  });
  const text = now?.join();
  useEffect(() => {
    if (text !== undefined) writeLocal(key, text);
  }, [key, text]);
  return now ?? kept;
}

/** Whether Today, asked before this page, found words met while reading. */
function useMetOnToday(): boolean {
  const client = useQueryClient();
  const [met] = useState(() =>
    client
      .getQueriesData<Slips>({ queryKey: ["slips", "today"] })
      .some(([, slips]) => !!slips?.met),
  );
  return met;
}

/** With words in Anki there is no Review here and there are no new words. */
export function WordTiles({
  anki,
  wide,
  read,
}: {
  anki: boolean;
  wide: boolean;
  /** The profile is read. Before it there is only the room. */
  read: boolean;
}) {
  const { slips, fresh, error, retry } = usePracticeSlips(read, "words");
  const review = useReview(read && !anki);
  const mode = anki ? "anki" : "own";
  // Before the first visit: the words met take a row of their own on a phone, and a line on a
  // computer.
  const met = useMetOnToday();
  const there = useKept(
    mode,
    anki ? [] : met ? ["more", "met"] : ["more"],
    slips && isThere(slips),
  );
  const shown = error ? [] : there;
  const none = anki && !shown.length;
  const size = !wide ? "phone" : window.matchMedia(LOW).matches ? "low" : "computer";
  const [ref, height] = usePlace(
    `words.tiles.${mode}.${size}`,
    anki ? 0 : usualHeight(size, met),
    read && !!slips && !error && (anki || review.settled),
    none,
  );
  if (!read) return height > 0 ? <div className="wt" style={{ height }} aria-hidden /> : null;
  if (none && !error) return null;
  const links = (id: Kind, { keys }: { keys: string[] }) =>
    id === "more" ? (
      <Link {...learnNewWords("words")} />
    ) : anki ? (
      <Link
        to="/practice"
        search={{ words: keys.join(","), start: "1", all: "1", from: "words" }}
      />
    ) : (
      <Link to="/review" search={{ more: "met", from: "words" }} />
    );
  return (
    <div className="wt">
      <div className="k-slips" ref={ref} style={slips || error ? undefined : { minHeight: height }}>
        {anki || review.never ? null : (
          <Slip
            title="Review"
            {...(review.count === undefined ? {} : { big: num.format(review.count) })}
            words={review.words}
            link={<Link to="/review" search={{ from: "words" }} />}
          />
        )}
        {shown.map((id) => {
          const slip = slips?.[id];
          return (
            <Slip
              key={id}
              title={NAMES[id]}
              {...(slip ? { big: num.format(slip.keys.length), words: slip.words } : {})}
              {...(slip && id === "met" ? { line: slips.met!.title } : {})}
              {...(slip && fresh === "now"
                ? { link: links(id, slip) }
                : { held: fresh === "old" ? ("hidden" as const) : ("shown" as const) })}
            />
          );
        })}
      </div>
      {error ? (
        <ErrorNotice error={error} title="The words could not be loaded." onRetry={retry} />
      ) : null}
    </div>
  );
}

/** A window where a computer's tiles are one line each, as in wordsPage.css. */
const LOW = "(max-height: 800px)";

/** How high the tiles are, as measured in Chromium. */
function usualHeight(size: "phone" | "low" | "computer", met: boolean): number {
  if (size === "low") return 49;
  if (size === "computer") return met ? 128 : 108;
  if (window.innerWidth < 400) return met ? 264 : 146;
  return met ? 226 : 108;
}

const num = new Intl.NumberFormat("en");
const SHOWN = 3;
/** Kept, so that the tile does not come and go while the cards are read. */
const NEVER = "vuurtoren.words.tiles.never";

/** The cards that Review has now, and its first words. */
function useReview(enabled: boolean) {
  const services = useServices();
  const now = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
    enabled,
  });
  const first = useQuery({
    queryKey: ["review", "first"],
    queryFn: () => services.dueWords({ limit: SHOWN }),
    enabled,
  });
  const none = !!now.data && now.data.due + (now.data.waiting ?? 0) === 0;
  // The starter words are cards too, and no one saved them.
  const has = useQuery({
    queryKey: ["review", "has-cards"],
    queryFn: async () =>
      !!(await services.lastReview()) ||
      (await services.nativeDecks()).some((d) => d.total > 0 && starterLevelOf(d.name) === null),
    enabled: enabled && none,
  });
  const [was] = useState(() => readLocal(NEVER) === "1");
  const never = now.data ? none && (has.isPending ? was : has.data === false) : was;
  const known = !!now.data && !(none && has.isPending);
  useEffect(() => {
    if (known) writeLocal(NEVER, never ? "1" : "0");
  }, [known, never]);
  const count = now.data && now.data.due + (now.data.waiting ?? 0) + now.data.fresh;
  return {
    count,
    /** The person has had no flashcard yet, so there is nothing to review. */
    never,
    words: count
      ? (first.data ?? []).map(({ key, article }) =>
          [article, splitMeaningKey(key).lemma].filter(Boolean).join(" "),
        )
      : [],
    settled: !now.isPending && !first.isPending && !(none && has.isPending),
  };
}
