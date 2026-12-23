import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useRef } from "react";
import { ChevronRight } from "lucide-react";
import { Skeleton, TextCover, useToast } from "@app/ui";
import { storyLine } from "./coverLine.js";
import { STORY_TYPE } from "./LibraryItem.js";
import { CoverArtwork, useFinished } from "./LibraryTextCover.js";
import { readingState } from "./shelving.js";
import { coverArtworkFor } from "../../services/coverArtwork.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { readStartLevel, storyRows } from "../../services/stories.js";
import type { TextListItem } from "../../services/types.js";
import { minutesLeft, readingWpm } from "../../textPages.js";
import { minutesFor } from "../reader/bookMath.js";
import { plural } from "../../format.js";
import "./storiesShelf.css";

/** The bundled stories with the learner's coverage (shared by the shelf and Today). */
export function useStoryShelf() {
  const services = useServices();
  return useQuery({ queryKey: ["stories"], queryFn: () => services.storyShelf() });
}

/** Open a bundled story: it joins Your texts (once) and the reader opens it. */
export function useOpenStory() {
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (slug: string) => services.openStory(slug),
    onSuccess: async (textId) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["texts"] }),
        qc.invalidateQueries({ queryKey: ["stories"] }),
      ]);
      void navigate({ to: "/read/$textId", params: { textId } });
    },
    onError: (e) => toast("Could not open the story", errorText(e)),
  });
}

/**
 * Stories for you: the graded stories that come with Vuurtoren as drawn covers, the learner's
 * level first and the other levels folded (the mock's frame library).
 */
export function StoriesShelf() {
  const services = useServices();
  const shelf = useStoryShelf();
  const rows = useMemo(() => storyRows(shelf.data ?? [], readStartLevel()), [shelf.data]);
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const open = useOpenStory();
  // The first of two fast taps: the second one comes before the page is drawn again.
  const opening = useRef(false);
  const openOnce = (slug: string) => {
    if (opening.current) return;
    opening.current = true;
    open.mutate(slug, { onSettled: () => (opening.current = false) });
  };

  if (shelf.isError) return null;
  const [mine, ...others] = rows;
  // "Start here" is for a beginner: the first row of A1.
  const start = mine?.level === "A1" ? ", Start here" : "";
  const covers = (row: Row) => (
    <ul className="lib-row">
      {row.covers.map((c) => (
        <Story
          key={c.slug}
          story={c}
          text={texts.data?.find((t) => t.id === c.textId)}
          pending={open.isPending}
          onOpen={() => openOnce(c.slug)}
        />
      ))}
    </ul>
  );
  return (
    <section className="lib-stories" aria-labelledby="lib-stories-title">
      <header className="stories-head">
        <h2 className="k-section-title" id="lib-stories-title">
          Stories for you
        </h2>
        {mine ? <Level level={mine.level} start={start} count={mine.covers.length} /> : null}
      </header>
      {shelf.isPending ? (
        <div className="lib-row" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="stories-skeleton" />
          ))}
        </div>
      ) : null}
      {mine ? <section aria-label={`${mine.level}${start}`}>{covers(mine)}</section> : null}
      {others.length ? (
        <details className="lib-fold">
          <summary>
            <ChevronRight size={16} aria-hidden />
            Other levels
            <span className="lib-fold-hint">{others.map((r) => r.level).join(", ")}</span>
          </summary>
          {others.map((row) => (
            <section key={row.level} className="stories-other" aria-label={row.level}>
              <header className="stories-head">
                <Level level={row.level} count={row.covers.length} />
              </header>
              {covers(row)}
            </section>
          ))}
        </details>
      ) : null}
    </section>
  );
}

type Row = ReturnType<typeof storyRows>[number];

/** The drawn pictures the mock gives these stories; the others are picked by their words. */
const MOCK_ART: Record<string, number> = {
  "de-elfstedentocht": 11,
  "de-kat-van-iedereen": 12,
  "de-koe-op-de-toren": 28,
  "de-laatste-bakker": 3,
  "de-steenhouwer": 25,
  "de-vuurtoren-van-texel": 5,
  "de-witte-wieven": 26,
  "een-brief-voor-opa": 4,
  "een-lamp-voor-sam": 21,
  "het-oude-kasteel": 28,
  "het-rijexamen": 7,
  "het-vrouwtje-van-stavoren": 8,
  "klaas-vaak": 26,
  "sint-maarten": 32,
};

/** A level's line: the level in bold, and its count at the right. */
function Level({ level, start, count }: { level: string; start?: string; count: number }) {
  return (
    <p className="stories-level">
      <b>{level}</b>
      {start} <span>{plural(count, "story", "stories")}</span>
    </p>
  );
}

/** One story: its drawn cover, and one line under it. */
function Story({
  story: c,
  text,
  pending,
  onOpen,
}: {
  story: Row["covers"][number];
  /** Its text in Your texts, once opened. */
  text: TextListItem | undefined;
  pending: boolean;
  onOpen: () => void;
}) {
  const finished = useFinished(c.textId ?? "", c.textId !== null);
  const state = text ? readingState(text) : null;
  const reading = state?.kind === "reading" ? state : null;
  const wpm = readingWpm();
  const art =
    MOCK_ART[c.slug] ??
    coverArtworkFor({ id: c.slug, title: c.title, sourceKind: "paste" }, `${c.line} ${c.summary}`)
      .coverArtwork ??
    0;
  return (
    <li className="lib-item" data-variant="shelf">
      {/* A story dragged onto one of your shelves joins your texts there. The drag sits on this
          box: Chromium starts no drag from a button. */}
      <div
        className="lib-item-cover"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(STORY_TYPE, c.slug);
          e.dataTransfer.setData("text/plain", c.title);
          e.dataTransfer.effectAllowed = "move";
          e.currentTarget.closest(".library")?.setAttribute("data-dragging", "");
        }}
      >
        <button
          type="button"
          className="lib-open"
          aria-label={c.textId ? `${c.title}, In your texts` : c.title}
          title={c.summary}
          disabled={pending}
          onClick={onOpen}
        >
          <TextCover
            title={c.title}
            kind="story"
            look="mounted"
            progress={reading ? reading.page / reading.pages : null}
            finished={finished}
            className="lib-illustrated-cover"
          >
            <CoverArtwork artwork={art} />
          </TextCover>
        </button>
      </div>
      <div className="lib-item-meta">
        <span>
          {storyLine({
            finished,
            left: reading && text ? minutesLeft(text, wpm) : null,
            opened: c.textId !== null,
            minutes: minutesFor(c.words, wpm),
          })}
        </span>
      </div>
    </li>
  );
}
