import type { ReactNode } from "react";

export interface NextUpProps {
  /** What comes next, as a heading. */
  name: ReactNode;
  /** A few words beside the name. */
  state?: ReactNode;
  /** A `<Meter />`, drawn higher here. */
  meter?: ReactNode;
  /** One Dutch line, as a rule with a `<Lit />` word. */
  line?: ReactNode;
  /** One or two large buttons. */
  action?: ReactNode;
}

/** The next thing to do on a page's sheet. The button goes under when the text needs the width. */
export function NextUp({ name, state, meter, line, action }: NextUpProps) {
  return (
    <div className="k-nx">
      <div className="k-nx-main">
        <div className="k-nx-head">
          <h2 className="k-nx-name">{name}</h2>
          {state ? (
            <>
              {" "}
              <span className="k-nx-state">{state}</span>
            </>
          ) : null}
        </div>
        {meter ? <div className="k-nx-meter">{meter}</div> : null}
        {line ? (
          <p className="k-nx-line" lang="nl">
            {line}
          </p>
        ) : null}
      </div>
      {action ? <div className="k-nx-act">{action}</div> : null}
    </div>
  );
}
