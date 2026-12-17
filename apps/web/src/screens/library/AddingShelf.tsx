import { Link } from "@tanstack/react-router";
import { TextCover, coverKind } from "@app/ui";
import { CircleAlert } from "lucide-react";
import { useTextImports } from "../../services/textImports.js";
import { textHue } from "./coverLine.js";

/**
 * The texts being added, first in Your texts: a cover each, with the step it is at, or that it
 * could not be added. A cover opens Add text, where the steps and the error stand in full.
 */
export function AddingShelf() {
  const imports = useTextImports();
  if (!imports.length) return null;
  return (
    <ul className="lib-row lib-adding" aria-label="Texts being added">
      {imports.map((job) => {
        const failed = job.state === "failed";
        return (
          <li key={job.id} className="lib-item" data-variant="shelf" data-adding={job.state}>
            <div className="lib-item-cover">
              <Link to="/import" className="lib-open" aria-label={job.title}>
                <TextCover
                  title={job.title}
                  kind={coverKind(job.kind === "scan" ? "image" : job.kind)}
                  tone="deep"
                  hue={textHue(job.id)}
                />
                <span className="lib-adding-mark" aria-hidden>
                  {failed ? <CircleAlert size={18} /> : <span className="k-spinner" />}
                </span>
              </Link>
            </div>
            <div className="lib-item-meta">
              {failed ? (
                <span className="lib-adding-failed">This text could not be added.</span>
              ) : (
                <span>{job.steps.at(-1) ?? "Preparing…"}</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
