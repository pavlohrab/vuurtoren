/** The time part of a backup folder name, like `20261204T091500Z` (UTC, no milliseconds). */
export function archiveStamp(at: Date): string {
  return at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}
