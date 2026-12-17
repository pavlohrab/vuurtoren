/**
 * Scan pages on Android: Google's document scanner and ML Kit reading the pages on the phone
 * (the app's `pageScan` bridge, PageScanPlugin.kt). The photos stay on the phone; only the words
 * go to the language server (`NlpClient.ocrText`).
 */
import type { OcrTextPage } from "@app/nlp-client";

/** Why Google's scanner cannot run: no Play services, its module could not be downloaded, or the phone cannot run it. */
export type ScanUnavailable = "no-play-services" | "module" | "unsupported";

/** The scanner's answer: a kept scan, Cancel, or why it cannot run. */
export type ScanStart =
  { id: string; pages: number } | { cancelled: true } | { unavailable: ScanUnavailable };

/** A scan kept on the phone (`created` in epoch ms). */
export interface SavedScan {
  id: string;
  created: number;
  pages: number;
}

/** A page photo for the check screen. */
export interface PagePhoto {
  src: string;
  width: number;
  height: number;
}

export interface PageScanner {
  available(): Promise<{ ok: true } | { ok: false; reason: "no-play-services" }>;
  scan(): Promise<ScanStart>;
  list(): Promise<SavedScan[]>;
  read(id: string, n: number): Promise<OcrTextPage>;
  photo(id: string, n: number): Promise<PagePhoto>;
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
