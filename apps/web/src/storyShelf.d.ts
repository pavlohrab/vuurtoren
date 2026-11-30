/** The story shelf's summary, made at build time (vite.config.ts, storyShelfBuild.ts). */
declare module "virtual:story-shelf" {
  const shelf: import("./services/storyShelfBuild.js").ShelfStory[];
  export default shelf;
}
