/** Nothing to practice yet: one next step, under the title. */
import { Link } from "@tanstack/react-router";
import { Dumbbell } from "lucide-react";
import type { ReactNode } from "react";
import { Button, EmptyState } from "@app/ui";
import { readStartLevel, storyToStart } from "../../services/stories.js";
import { useOpenStory, useStoryShelf } from "../library/StoriesShelf.js";

export const EMPTY = {
  title: "Nothing to practice yet",
  line: "Save a word while you read, and you can practice it here.",
};

/** The way on. It waits until the story is known, so it does not change under a finger. */
export function useEmptyAction(size: "md" | "lg" = "md"): ReactNode {
  const stories = useStoryShelf();
  const openStory = useOpenStory();
  const story = stories.data ? storyToStart(stories.data, readStartLevel()) : null;
  return stories.isPending ? undefined : story ? (
    <Button
      variant="primary"
      size={size}
      busy={openStory.isPending}
      onClick={() => openStory.mutate(story.slug)}
    >
      Read {story.title}
    </Button>
  ) : (
    <Link to="/library" className={`k-btn k-btn--primary${size === "lg" ? " k-btn--lg" : ""}`}>
      Find something to read
    </Link>
  );
}

export function PracticeEmpty() {
  const action = useEmptyAction();
  return (
    <EmptyState
      icon={<Dumbbell size={20} />}
      title={EMPTY.title}
      description={EMPTY.line}
      action={action}
    />
  );
}
