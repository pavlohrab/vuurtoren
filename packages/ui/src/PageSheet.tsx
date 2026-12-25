import { type ReactNode, useContext, useState } from "react";
import { Skeleton } from "./Feedback.js";
import { ComputerFrameContext } from "./mode.js";
import { PageHead, type PageHeadProps } from "./PageHead.js";

export interface PageSheetProps extends PageHeadProps {
  /** A `<NoticeLine />` about the page, right after the head. On a phone it is drawn there too. */
  notice?: ReactNode;
  /** The next thing to do, under the title. Drawn on a computer only. */
  next?: ReactNode;
  /**
   * What stands under the title on a phone. With it the phone has a sheet too, from edge to edge.
   * `true` is a sheet with the head alone.
   */
  phone?: ReactNode;
  /**
   * A picture at the sheet's right, up to its edges. It is as high as the sheet and never makes
   * it higher. Drawn on a computer only.
   */
  aside?: ReactNode;
  /**
   * `next` is still loading. `true` draws quiet bars the size of a name, a line and a button.
   * A node is the page's own bars, for a `next` of another size.
   */
  waiting?: ReactNode;
  /** The page under the sheet's line. */
  children?: ReactNode;
}

/**
 * What a page stands on: the first child of its `.page`. On a computer a sheet over the full
 * width with the head on it and a line that closes it. On a phone a sheet with `phone`, and
 * without that exactly `PageHead`.
 */
export function PageSheet({
  notice,
  next,
  phone,
  aside,
  waiting = false,
  children,
  titleAs = "h1",
  focusOnOpen = titleAs === "h1",
  ...head
}: PageSheetProps) {
  const computer = useContext(ComputerFrameContext);
  // A window made narrower or wider draws the head again. The page did not open again.
  const [openedOn] = useState(computer);
  const [redrawn, setRedrawn] = useState(false);
  if (computer !== openedOn && !redrawn) setRedrawn(true);
  const busy = Boolean(waiting);
  const title = <PageHead {...head} titleAs={titleAs} focusOnOpen={focusOnOpen && !redrawn} />;
  // The body has the same place in both, so it keeps what was typed in it.
  return (
    <>
      {computer ? (
        <div className="k-psheet" data-aside={aside ? "" : undefined} aria-busy={busy || undefined}>
          {title}
          {notice}
          {waiting === true ? (
            <Waiting lines={aside ? 2 : 1} />
          ) : busy || next ? (
            <div className="k-psheet-next">{busy ? waiting : next}</div>
          ) : null}
          {aside ? <div className="k-psheet-aside">{aside}</div> : null}
        </div>
      ) : phone ? (
        <div className="k-psheet-phone">
          {title}
          {notice}
          {phone === true ? null : <div className="k-psheet-phone-on">{phone}</div>}
        </div>
      ) : (
        title
      )}
      {computer || phone ? null : notice}
      {children}
    </>
  );
}

/* NextUp's own frame, so the button goes under where the loaded one does. A line of its Dutch is
   37.5px, and beside a picture a sentence usually takes two. */
const Waiting = ({ lines }: { lines: 1 | 2 }) => (
  <div className="k-psheet-next k-psheet-wait" aria-hidden>
    <div className="k-nx">
      <div className="k-nx-main">
        <Skeleton className="k-psheet-wait-name" style={{ height: 24 }} />
        <Skeleton className="k-psheet-wait-line" style={{ height: lines === 2 ? 75 : 38 }} />
      </div>
      <div className="k-nx-act">
        <Skeleton className="k-psheet-wait-go" style={{ height: 48 }} />
      </div>
    </div>
  </div>
);
