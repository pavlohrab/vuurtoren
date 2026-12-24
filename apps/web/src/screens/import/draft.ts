import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

/** What was typed or chosen on Add text. The careful tick is not kept: unticked at each visit. */
export interface Draft {
  title: string;
  content: string;
  url: string;
  pdfFile: File | null;
  imageFile: File | null;
  /** The share and the ?url that have filled a field already. */
  sharedSeen: string | undefined;
  urlSeen: string | undefined;
}

const EMPTY: Draft = {
  title: "",
  content: "",
  url: "",
  pdfFile: null,
  imageFile: null,
  sharedSeen: undefined,
  urlSeen: undefined,
};

let left: { entry: string | undefined; draft: Draft } | null = null;

/**
 * The form's fields. They come back with the same history entry (Back from Your devices, or the
 * page drawn again), while a new visit starts empty. `drop`: the text was added.
 */
export function useDraft() {
  const router = useRouter();
  const at = router.history.location;
  const entry = useRef(at.state.key);
  if (at.pathname === "/import") entry.current = at.state.key;
  const [draft, setDraft] = useState<Draft>(() =>
    left && left.entry === entry.current ? left.draft : EMPTY,
  );
  const latest = useRef(draft);
  latest.current = draft;
  const dropped = useRef(false);
  useEffect(() => {
    dropped.current = false;
    return () => {
      left = dropped.current ? null : { entry: entry.current, draft: latest.current };
    };
  }, []);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const drop = () => {
    dropped.current = true;
    left = null;
  };
  return { draft, set, drop };
}
