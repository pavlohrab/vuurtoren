/**
 * The end of a text, in three parts (mock journey 05): Reading (the next text with Read next, and
 * Back to library always), Words (what was met, Words from this text) and Practice (these words,
 * Talk about this text), each only when it has something. No confetti.
 */
import { useEffect } from "react";
import { play as playSound } from "../practice/feel.js";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Dumbbell, ListChecks, MessagesSquare, RotateCcw } from "lucide-react";
import { Button, Skeleton, TextCover, useNativeMode } from "@app/ui";
import { readLastText } from "../lastText.js";
import { useServices } from "../services/context.js";
import { pickContinue } from "../textPages.js";
import { useAIReady } from "./StoryForm.js";
import { LibraryTextCover } from "./library/LibraryTextCover.js";
import { useOpenStory, useStoryShelf } from "./library/StoriesShelf.js";
import { nextStory, readStartLevel } from "../services/stories.js";
import { storyCoverUrl } from "../services/storyCovers.js";
import { coverLine } from "./library/coverLine.js";
import { plural } from "../format.js";

const fmt = (n: number) => n.toLocaleString("en");

export function TextComplete({
  textId,
  title,
  wordCount,
  onReadAgain,
}: {
  textId: string;
  title: string;
  wordCount: number;
  onReadAgain: () => void;
}) {
  const services = useServices();
  const native = useNativeMode();
  // Talk needs the learner's own AI: without one the link would lead to a setup page.
  const aiReady = useAIReady();
  const words = useQuery({
    queryKey: ["textWords", textId],
    queryFn: () => services.textWords(textId),
    retry: false,
  });
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const others = (texts.data ?? []).filter((t) => t.id !== textId);
  const last = readLastText();
  const next = pickContinue(others, last === textId ? null : last);
  const stories = useStoryShelf();
  const openStory = useOpenStory();

  const list = words.data ?? [];
  const inAnki = list.filter(
    (w) => w.entry.anki.status !== "absent" && w.entry.anki.status !== "unavailable",
  ).length;
  const toDecide = list.filter((w) => w.entry.anki.status === "absent").length;
  const keys = list.map((w) => w.key);
  const talkWords = list.slice(0, 6).map((w) => w.lemma);
  // Next: an unread story near the learner's level, else one of their own texts (R7).
  const story = stories.data ? nextStory(stories.data, readStartLevel()) : null;
  const nextLine = story
    ? `Around ${story.level}${story.newWords ? ` · ${plural(story.newWords, "new word")}` : ""}`
    : next
      ? coverLine(next.text.level ?? next.text.roughLevel, next.text.newTypes)
      : null;

  useEffect(() => {
    playSound("done");
  }, []);

  return (
    <section className="text-done" aria-labelledby="text-done-h">
      {/* A checkmark that draws itself, with the three-note chime (mock-reader-book-2.html). */}
      <svg className="text-done-check" viewBox="0 0 90 90" aria-hidden>
        <circle cx="45" cy="45" r="40" />
        <path d="M27 46 l12 12 l24 -26" />
      </svg>
      <h2 id="text-done-h" className="text-done-title">
        {title}
      </h2>
      <p className="text-done-lede">You read all {fmt(wordCount)} words.</p>
      {/* Reading: the next story or text, or the way back; Back to library always (R1, R7). */}
      {story || next ? (
        <div className="text-done-nextcard">
          <span className="text-done-cover" aria-hidden>
            {story ? (
              <TextCover
                title={story.title}
                kind="paste"
                showLabel={false}
                size="sm"
                imageUrl={storyCoverUrl(story.slug) ?? null}
              />
            ) : (
              <LibraryTextCover text={next!.text} showLabel={false} size="sm" />
            )}
          </span>
          <div className="text-done-nextmain">
            <span className="k-overline">Next</span>
            <span className="text-done-nexttitle">{story ? story.title : next!.text.title}</span>
            {nextLine ? <span className="text-done-nextmeta">{nextLine}</span> : null}
            <div className="text-done-nextgo">
              {story ? (
                <Button
                  variant="primary"
                  disabled={openStory.isPending}
                  onClick={() => openStory.mutate(story.slug)}
                >
                  Read next
                </Button>
              ) : (
                <Link
                  to="/read/$textId"
                  params={{ textId: next!.text.id }}
                  className="k-btn k-btn--primary"
                >
                  Read next
                </Link>
              )}
              <Link to="/" className="k-btn k-btn--ghost">
                Back to library
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <Link to="/" className="k-btn k-btn--primary text-done-home">
          Back to library
        </Link>
      )}
      {words.isPending ? (
        <Skeleton style={{ height: 72, width: "100%" }} />
      ) : list.length > 0 ? (
        <section className="text-done-part" aria-labelledby="text-done-words">
          <h3 id="text-done-words" className="k-overline">
            Words
          </h3>
          <dl className="text-done-stats">
            <div>
              <dt>New words</dt>
              <dd>{fmt(list.length)}</dd>
            </div>
            <div>
              <dt>{native ? "In your words" : "In Anki"}</dt>
              <dd className="text-done-known">{fmt(inAnki)}</dd>
            </div>
            <div>
              <dt>Still to decide</dt>
              <dd className="text-done-learn">{fmt(toDecide)}</dd>
            </div>
          </dl>
          <Link to="/read/$textId/words" params={{ textId }} className="practice-next-link">
            <ListChecks size={18} aria-hidden />
            <span>Words from this text</span>
            <ArrowRight size={16} aria-hidden />
          </Link>
        </section>
      ) : null}
      {keys.length > 0 || aiReady ? (
        <nav className="text-done-part" aria-labelledby="text-done-practice">
          <h3 id="text-done-practice" className="k-overline">
            Practice
          </h3>
          {keys.length > 0 ? (
            <Link
              to="/practice"
              search={{ words: keys.join(","), from: `done:${textId}` }}
              className="practice-next-link"
            >
              <Dumbbell size={18} aria-hidden />
              <span>Practise these {plural(keys.length, "word")}</span>
              <ArrowRight size={16} aria-hidden />
            </Link>
          ) : null}
          {aiReady ? (
            <Link
              to="/talk"
              search={{ topic: title, ...(talkWords.length ? { words: talkWords.join(",") } : {}) }}
              className="practice-next-link"
            >
              <MessagesSquare size={18} aria-hidden />
              <span>Talk about this text</span>
              <ArrowRight size={16} aria-hidden />
            </Link>
          ) : null}
        </nav>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onReadAgain}>
        <RotateCcw size={14} aria-hidden /> Read it again
      </Button>
    </section>
  );
}
