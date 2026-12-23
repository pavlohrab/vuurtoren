/** Nothing to practice yet: one next step, under the title. */
import { Link } from "@tanstack/react-router";
import { Dumbbell } from "lucide-react";
import { Button, EmptyState } from "@app/ui";
import { readStartLevel, storyToStart } from "../../services/stories.js";
import { useOpenStory, useStoryShelf } from "../library/StoriesShelf.js";

export function PracticeEmpty() {
  const stories = useStoryShelf();
  const openStory = useOpenStory();
  const story = stories.data ? storyToStart(stories.data, readStartLevel()) : null;
  return (
    <EmptyState
      icon={<Dumbbell size={20} />}
      title="Nothing to practice yet"
      description="Exercises start with the words you study while you read."
      // Its button waits until the story is known, so it does not change under a finger.
      action={
        stories.isPending ? undefined : story ? (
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
  );
}
