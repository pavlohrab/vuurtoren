/**
 * Whether a build has the element gallery (/elements): the dev server and `VITE_ELEMENTS=1`,
 * never a release build. router.tsx spells out the same expression where it imports the page,
 * so the bundler can drop it.
 */
export function elementsEnabled(env: { DEV: boolean; VITE_ELEMENTS?: string }): boolean {
  return env.DEV || env.VITE_ELEMENTS === "1";
}
