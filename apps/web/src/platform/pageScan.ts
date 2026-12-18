/**
 * Scan pages on Android: Google's document scanner and ML Kit's layout of each page, read on the
 * phone (the app's `pageScan` bridge, PageScanPlugin.kt). Each page's photo and layout go to the
 * learner's own server or computer, which reads the letters (`NlpClient.ocrPage`); the phone
 * keeps the photos until the text is added or the scan is deleted.
 */
import type { OcrTextPage } from "@app/nlp-client";

/** Why Google's scanner cannot run: no Play services, its module could not be downloaded, or the phone cannot run it. */
export type ScanUnavailable = "no-play-services" | "module" | "unsupported";

/** The scanner's answer: a kept scan, Cancel, or why it cannot run. */
type ScanStart =
  { id: string; pages: number } | { cancelled: true } | { unavailable: ScanUnavailable };

/** A scan kept on the phone (`created` in epoch ms), with the text checked on the check screen
 * when it could not be added yet, and the server's title of that text. */
export interface SavedScan {
  id: string;
  created: number;
  pages: number;
  text: string | null;
  title: string | null;
}

/** The long side of a page photo the server reads (its `rapid.MAX_SIDE`). */
export const READ_SIDE = 2000;

/** A page photo: for the check screen, or for the server to read. */
interface PagePhoto {
  src: string;
  width: number;
  height: number;
}

export interface PageScanner {
  available(): Promise<{ ok: true } | { ok: false; reason: "no-play-services" }>;
  scan(): Promise<ScanStart>;
  list(): Promise<SavedScan[]>;
  read(id: string, n: number): Promise<OcrTextPage>;
  /** Page `n` as a JPEG data URL: long side 1400 for the check screen, or `longSide` (200 to
   * `READ_SIDE`) for the server to read. */
  photo(id: string, n: number, longSide?: number): Promise<PagePhoto>;
  /** Keep the checked text and its title with the scan, when no language server answered to
   * add it. */
  keepText(id: string, text: string, title?: string): Promise<void>;
  discard(id: string): Promise<void>;
}

const UNAVAILABLE: Record<ScanUnavailable, string> = {
  "no-play-services": "Scanning needs Google Play services.",
  module: "Google's scanner could not be downloaded.",
  unsupported: "This phone can't run Google's scanner.",
};

/** Why Scan pages is not there, and the photo path when the server reads photos. */
export function scanUnavailableLine(reason: ScanUnavailable, photos: boolean): string {
  return UNAVAILABLE[reason] + (photos ? " You can take a photo instead." : "");
}
