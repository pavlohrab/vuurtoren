import { useEffect, useState } from "react";
import { Skeleton } from "@app/ui";

/** The shelf while the texts are read, only when that takes longer than 150 ms. */
export function LibraryLoading() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 150);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="shelf" aria-busy>
      {late
        ? [0, 1, 2, 3].map((i) => (
            <Skeleton key={i} style={{ aspectRatio: "4 / 5", borderRadius: 12 }} />
          ))
        : null}
    </div>
  );
}
