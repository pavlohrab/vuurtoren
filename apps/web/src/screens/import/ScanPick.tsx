import { useQuery } from "@tanstack/react-query";
import { ScanLine } from "lucide-react";
import { Button } from "@app/ui";
import { currentDevice } from "../../platform/index.js";
import type { PageScanner, ScanUnavailable } from "../../platform/pageScan.js";

export type ScannerState = "checking" | { ok: true } | { ok: false; reason: ScanUnavailable };

/**
 * Google's document scanner on this phone, and whether it can run (Play services checked once).
 * Null where the device has no page scanner (a browser, a computer).
 */
export function usePageScanner(): { scanner: PageScanner; state: ScannerState } | null {
  const scanner = currentDevice().pageScanner;
  const available = useQuery({
    queryKey: ["page-scan", "available"],
    queryFn: () => scanner!.available(),
    enabled: scanner !== null,
    staleTime: Infinity,
    retry: false,
  });
  if (!scanner) return null;
  if (available.isPending) return { scanner, state: "checking" };
  // A bridge that failed to answer: as without Play services, so the photo path stays.
  const state = available.data ?? { ok: false as const, reason: "no-play-services" as const };
  return { scanner, state };
}

/** Scan pages: opens Google's scanner (the page reads the pages as soon as it is done). */
export function ScanPick({ onScan, disabled }: { onScan: () => void; disabled: boolean }) {
  return (
    <Button variant="primary" onClick={onScan} disabled={disabled}>
      <ScanLine size={16} aria-hidden /> Scan pages
    </Button>
  );
}
