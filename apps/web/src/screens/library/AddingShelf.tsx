import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CircleAlert, ScanEye } from "lucide-react";
import { useEffect } from "react";
import { useServices } from "../../services/context.js";
import { textImports, useLandedTexts, useTextImports } from "../../services/textImports.js";
import "./addingShelf.css";

/**
 * The rows to draw. A saved text keeps its row until the list of texts has it, so it is always in
 * one place. The list is read again for it; a text that such a read does not have was deleted.
 */
function useAddingRows() {
  const services = useServices();
  const qc = useQueryClient();
  const imports = useTextImports();
  const landed = useLandedTexts();
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const fetched = texts.isFetched;
  const have = new Set(texts.data?.map((t) => t.id));
  const missing = (textId: string | undefined) => !textId || !have.has(textId);
  const unread = [...imports, ...landed].flatMap((j) => (j.textId ? [j.textId] : [])).join();
  const gone = landed.map((j) => j.id).join();
  useEffect(() => {
    // The first read may have begun before the text was saved: the list is read again after it.
    if (!unread || !fetched) return;
    void qc.invalidateQueries({ queryKey: ["texts"] }, { throwOnError: true }).then(
      () => {
        for (const id of gone.split(",")) textImports.settle(id);
      },
      // Not read: the row stays.
      () => {},
    );
  }, [qc, unread, gone, fetched]);
  return [...imports, ...landed].filter((j) => missing(j.textId));
}

/**
 * The texts being added, first in Your texts: a row each. It says that the text is being added
 * and the step it is at, or that it could not be added. A text waiting for the learner to check
 * its words says Check this text. A row opens Add text, where the steps, the error or the check
 * screen stand in full.
 */
export function AddingShelf() {
  const imports = useAddingRows();
  if (!imports.length) return null;
  return (
    <ul className="lib-adding" aria-label="Texts being added">
      {imports.map((job) => {
        const failed = job.state === "failed";
        const check = !failed && job.review !== undefined;
        const step = failed || check ? undefined : job.steps.at(-1);
        return (
          <li key={job.id} data-adding={check ? "check" : job.state}>
            <Link
              to="/import"
              className="adding-row"
              {...(check ? { "aria-label": `Check this text: ${job.title}` } : {})}
            >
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
