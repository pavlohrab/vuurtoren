import { Link } from "@tanstack/react-router";
import { Dumbbell } from "lucide-react";
import { Button, EmptyState } from "@app/ui";
import type { storyToStart } from "../../services/stories.js";
import type { PracticeOverview } from "../../services/types.js";
import { PageHeader } from "../../shell/PageHeader.js";
import type { useOpenStory, useStoryShelf } from "../library/StoriesShelf.js";
import { PracticeToday } from "./overview.js";

interface PracticeEmptyProps {
  o: PracticeOverview;
  story: ReturnType<typeof storyToStart>;
  stories: ReturnType<typeof useStoryShelf>;
  openStory: ReturnType<typeof useOpenStory>;
}

/** Nothing due, nothing new and no lesson to offer: no Start, one next step instead. */
export function PracticeEmpty({ o, story, stories, openStory }: PracticeEmptyProps) {
  const fresh = o.learned === 0 && o.lastSession === null && !o.cardWords;
  return (
    <>
      <PageHeader title="Practice" />
      {!fresh ? <PracticeToday overview={o} /> : null}
      <EmptyState
        icon={<Dumbbell size={20} />}
        title={fresh ? "Nothing to practice yet" : "All caught up"}
        description={
          fresh
            ? "Exercises start with the words you study while you read."
            : "You’re done with today’s exercises."
        }
        action={
          stories.isPending ? undefined : fresh && story ? (
            <Button
              variant="primary"
              disabled={openStory.isPending}
              onClick={() => openStory.mutate(story.slug)}
            >
              Read {story.title}
            </Button>
          ) : (
            <Link to="/library" className="k-btn k-btn--primary">
              Find something to read
            </Link>
          )
        }
      />
    </>
  );
}
