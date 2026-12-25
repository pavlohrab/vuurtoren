import { describe, expect, it } from "vitest";
import { STORY_LEVELS, loadStories } from "./stories.js";
import { coverPicture, storyArt } from "./storyCovers.js";

describe("a story's drawing", () => {
  it("every bundled story has one, and none repeats on a level's shelf", async () => {
    const stories = await loadStories();
    for (const level of STORY_LEVELS) {
      const own = stories.filter((s) => s.level === level).map((s) => storyArt(s.slug));
      expect(own).not.toContain(undefined);
      expect(new Set(own).size).toBe(own.length);
    }
  }, 30_000);

  it("is the cover unless the person chose one", () => {
    const drawn = storyArt("klaas-vaak");
    expect(coverPicture(null, "klaas-vaak", 4)).toEqual({ imageUrl: null, artwork: drawn });
    expect(coverPicture("blob:own", "klaas-vaak", 4)).toEqual({ imageUrl: "blob:own" });
    // Another text, or a story that no longer comes with the app: as before.
    expect(coverPicture(null, null, 4)).toEqual({ imageUrl: null, artwork: 4 });
    expect(coverPicture(null, "gone", undefined)).toEqual({ imageUrl: null });
    // The chosen picture is still being read: nothing else shows first.
    expect(coverPicture(undefined, "klaas-vaak", 4)).toEqual({ imageUrl: null, waiting: true });
  });
});
