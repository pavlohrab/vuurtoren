/**
 * What to read next, the same on Today and on Library: the text you are reading, else the next
 * story. Library draws it in its band (`library/ContinueBand.tsx`), Today in `ContinueReading`.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { readLastText, readLastTextAt } from "../../lastText.js";
import { useServices } from "../../services/context.js";
import {
  nextStory,
  readStartLevel,
  shelfLevel,
  type StoryCover,
  storyToStart,
} from "../../services/stories.js";
import type { TextListItem } from "../../services/types.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { minutesLeft, pickContinue, pickOpened, readingWpm } from "../../textPages.js";
import { useOpenStory, useStoryShelf } from "../library/StoriesShelf.js";
import { minutesFor } from "../reader/bookMath.js";

/** The sentence that starts at `at`, or that `at` stands in. */
function lineAt(content: string, at: number): string {
  for (const s of new Intl.Segmenter("nl", { granularity: "sentence" }).segment(content)) {
    for (const line of s.segment.split("\n")) {
      if (line.trim() && s.index + s.segment.indexOf(line) + line.trimEnd().length > at)
        return line.trim();
    }
  }
  return "";
}

/** The title each page showed last, whose lines it keeps room for while it loads. */
const TITLE_KEY = {
  today: "vuurtoren.today.title",
  library: "vuurtoren.library.title",
} as const;

const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

/** `title` says what it is, as "Continue reading" or "Your first story". */
export type Continue = { title: string } & (
  | {
      kind: "waiting";
      /** The title shown last, to keep its lines. */
      last: string | null;
    }
  | {
      kind: "book";
      text: TextListItem;
      started: boolean;
      level: string | null | undefined;
      /** Its minutes, or how many are left. */
      time: string;
      /** The first unread line. Undefined while it loads. */
      line: string | undefined;
    }
  | {
      kind: "story";
      story: StoryCover;
      level: string;
      time: string;
      line: string | undefined;
      open: () => void;
      opening: boolean;
    }
  | { kind: "failed"; retry: () => void }
  | {
      kind: "none";
      /** There are texts to choose from. */
      texts: boolean;
    }
);

/** `waiting`: the page does not know its place yet, so it stays "waiting". */
export function useContinue(page: keyof typeof TITLE_KEY, waiting = false): Continue {
  const services = useServices();
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    // Plans of older texts follow in the background: ask again until they are all there.
    refetchInterval: (q) => (q.state.data?.some((t) => t.planning) ? 1500 : false),
  });
  // Until the list's reading plans are made: titles and page counts, which is all a book in
  // progress needs. It came last on a phone otherwise, and the page jumped.
  const quick = useQuery({
    queryKey: ["texts", "quick"],
    queryFn: () => services.listTexts({ quick: true }),
    enabled: texts.data === undefined,
  });
  const stories = useStoryShelf();
  const openStory = useOpenStory();
  const cont = texts.data
    ? pickContinue(texts.data, readLastText(), readLastTextAt())
    : // Without the plans, all but the text known best (which the plans tell): wait for those.
      quick.data
      ? pickOpened(quick.data, readLastText(), readLastTextAt())
      : null;
  const loading = waiting || (!cont && (texts.isPending || stories.isPending));
  const book = loading ? null : cont;
  const t = book?.text;
  const line = useQuery({
    queryKey: ["firstLine", t?.id, t?.lastSegment, t?.place?.char],
    queryFn: async () => {
      const view = t && (await services.getReading(t.id));
      if (!view) return "";
      const page = view.plans[Math.min(t.lastSegment, view.plans.length - 1)];
      return lineAt(view.text.content, view.text.place?.char ?? page?.segment.charStart ?? 0);
    },
    enabled: t !== undefined,
  });
  // Nothing was ever opened or added.
  const story =
    !loading && !book && !stories.isError && stories.data
      ? (storyToStart(stories.data, readStartLevel()) ?? nextStory(stories.data, readStartLevel()))
      : null;
  const shown = t?.title ?? story?.title;
  useEffect(() => {
    if (shown !== undefined) writeLocal(TITLE_KEY[page], shown);
  }, [page, shown]);

  const title = "Continue reading";
  if (loading) return { kind: "waiting", title, last: readLocal(TITLE_KEY[page]) };
  if (book) {
    const left = minutes(minutesLeft(book.text, readingWpm()));
    return {
      kind: "book",
      title: book.started ? title : "Next to read",
      ...book,
      level: book.text.level ?? book.text.roughLevel,
      // Minutes, as the reader says them: its pages are screens, not the plan's pages.
      time: book.started ? `${left} left` : left,
      line: line.isError ? "" : line.data,
    };
  }
  if (stories.isError) return { kind: "failed", title, retry: () => void stories.refetch() };
  // With no story to show the heading stays "Continue reading".
  if (!story) return { kind: "none", title, texts: !!texts.data?.length };
  return {
    kind: "story",
    title:
      texts.data?.length === 0
        ? "Your first story"
        : story.level === shelfLevel(stories.data!, readStartLevel())
          ? "A story at your level"
          : "Next to read",
    story,
    level: story.level,
    time: minutes(minutesFor(story.words, readingWpm())),
    line: story.line,
    open: () => openStory.mutate(story.slug),
    opening: openStory.isPending,
  };
}
