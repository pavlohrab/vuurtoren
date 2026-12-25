import { useEffect, useState } from "react";
import { readLocal, writeLocal } from "../../storage/local.js";

const KEY = "vuurtoren.practice.voice";

/**
 * The line that says there is no Dutch voice: seen, only its room, or absent. A browser can need a
 * second to know its voices, so until then the line has its room and nothing under it moves. The
 * room stays for this visit when a voice comes after all, and a device that had one gets none.
 */
export function useVoiceLine(voice: boolean | undefined): "seen" | "room" | null {
  const [room] = useState(() => voice === undefined && readLocal(KEY) !== "1");
  useEffect(() => {
    if (voice !== undefined) writeLocal(KEY, voice ? "1" : "0");
  }, [voice]);
  return voice === false ? "seen" : room ? "room" : null;
}
