import { Link } from "@tanstack/react-router";
import { ArrowRight, CircleAlert, ScanEye } from "lucide-react";
import { useTextImports } from "../../services/textImports.js";
import "./addingShelf.css";

/**
 * The texts being added, first in Your texts: a row each. It says that the text is being added
 * and the step it is at, or that it could not be added. A text waiting for the learner to check
 * its words says Check this text. A row opens Add text, where the steps, the error or the check
 * screen stand in full.
 */
export function AddingShelf() {
  const imports = useTextImports();
  if (!imports.length) return null;
  return (
    <ul className="lib-adding" aria-label="Texts being added">
      {imports.map((job) => {
        const failed = job.state === "failed";
        const check = !failed && job.review !== undefined;
        const step = failed || check ? undefined : job.steps.at(-1);
        return (
          <li key={job.id} data-adding={check ? "check" : job.state}>
            <Link to="/import" className="adding-row">
              <span className="adding-mark" aria-hidden>
                {failed ? (
                  <CircleAlert size={18} />
                ) : check ? (
                  <ScanEye size={18} />
                ) : (
                  <span className="k-spinner" />
                )}
              </span>
              <span className="adding-main">
                <b lang="nl" dir="auto">
                  {job.title}
                </b>
                <span className="adding-say">
                  {failed
                    ? "This text could not be added."
                    : check
                      ? "Check this text"
                      : "This text is being added. You can go on reading."}
                </span>
                {step ? <span className="adding-step">{step}</span> : null}
              </span>
              <ArrowRight size={16} className="adding-go" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
