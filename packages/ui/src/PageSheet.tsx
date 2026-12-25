import { type ReactNode, useContext, useState } from "react";
import { Skeleton } from "./Feedback.js";
import { ComputerFrameContext } from "./mode.js";
import { PageHead, type PageHeadProps } from "./PageHead.js";

export interface PageSheetProps extends PageHeadProps {
  /** The next thing to do, under the title. Drawn on a computer only. */
  next?: ReactNode;
  /**
   * A picture at the sheet's right, up to its edges. It is as high as the sheet and never makes
   * it higher. Drawn on a computer only.
   */
  aside?: ReactNode;
  /** `next` is still loading: quiet bars of its size keep the sheet's height. */
  waiting?: boolean;
  /** The page under the sheet's line. */
  children?: ReactNode;
}

/**
 * What a page stands on: the first child of its `.page`. On a computer a sheet over the full
 * width with the head on it and a line that closes it. On a phone exactly `PageHead`.
 */
export function PageSheet({
  next,
  aside,
  waiting = false,
  children,
  focusOnOpen = true,
  ...head
}: PageSheetProps) {
  const computer = useContext(ComputerFrameContext);
  // A window made narrower or wider draws the head again. The page did not open again.
  const [openedOn] = useState(computer);
  const [redrawn, setRedrawn] = useState(false);
  if (computer !== openedOn && !redrawn) setRedrawn(true);
  const title = <PageHead {...head} focusOnOpen={focusOnOpen && !redrawn} />;
  // The body has the same place in both, so it keeps what was typed in it.
  return (
    <>
      {computer ? (
        <div className="k-psheet" aria-busy={waiting || undefined}>
          {title}
          {waiting ? <Waiting /> : next ? <div className="k-psheet-next">{next}</div> : null}
          {aside ? <div className="k-psheet-aside">{aside}</div> : null}
        </div>
      ) : (
        title
      )}
      {children}
    </>
  );
}

const Waiting = () => (
  <div className="k-psheet-next k-psheet-wait" aria-hidden>
    <Skeleton className="k-psheet-wait-name" />
    <Skeleton className="k-psheet-wait-line" />
    <Skeleton className="k-psheet-wait-go" />
  </div>
);
