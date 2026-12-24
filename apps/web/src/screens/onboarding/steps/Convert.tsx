import { errorText } from "../../../services/errors.js";
import { Button, PageHead, Spinner } from "@app/ui";
import { useAnkiConversion, useConvert } from "../../settings/ConvertAnki.js";
import { useFocusResult } from "./useFocusResult.js";

/** The Anki words can become Vuurtoren words. */
export function Convert({ onLeave }: { onLeave: (done: boolean) => void }) {
  const conversion = useAnkiConversion(true);
  const { run: convert, progress } = useConvert(false);
  const result = useFocusResult(convert.error);
  return (
    <>
      <PageHead
        title="Make your Anki words Vuurtoren words?"
        line={
          conversion.data
            ? `${conversion.data.words.toLocaleString("en")} of your notes are Dutch words Vuurtoren knows.`
            : null
        }
      />
      {conversion.data ? (
        <>
          <ul className="ob-result-list">
            <li>Your reviews stay.</li>
            <li>Each card gets Vuurtoren&rsquo;s meaning, example sentence and recordings.</li>
            <li>Pictures stay.</li>
          </ul>
          <Button
            className="ob-go"
            variant="primary"
            size="lg"
            busy={convert.isPending}
            onClick={() => convert.mutate(undefined, { onSuccess: () => onLeave(true) })}
          >
            {convert.isPending ? <Spinner label="Converting" /> : null}
            {convert.isPending && progress ? progress : "Yes, convert them"}
          </Button>
          <button
            type="button"
            className="k-link k-link--sm ob-link"
            disabled={convert.isPending}
            onClick={() => onLeave(false)}
          >
            Keep my Anki cards
          </button>
          {convert.isError ? (
            <p role="alert" className="error-text" ref={result} tabIndex={-1}>
              {errorText(convert.error)}
            </p>
          ) : null}
        </>
      ) : (
        <Spinner label="Looking at your words" />
      )}
    </>
  );
}
