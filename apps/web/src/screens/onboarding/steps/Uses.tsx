import { Button, PageHead } from "@app/ui";
import { ArrowRight } from "lucide-react";
import { currentDevice } from "../../../platform/index.js";

const WHERE = {
  android: "on this phone",
  desktop: "on this computer",
  browser: "in this browser",
} as const;

/** The first question. The answer is the button, and neither looks like the advised one. */
export function Uses({
  busy,
  onAnswer,
  onOtherDevice,
}: {
  /** The answer is being saved. */
  busy: boolean;
  onAnswer: (usesAnki: boolean) => void;
  onOtherDevice: () => void;
}) {
  const { kind } = currentDevice();
  return (
    <>
      <PageHead
        title="Do you use Anki?"
        line={`Vuurtoren helps you read Dutch and keep the words you meet. It is free, and your words stay ${WHERE[kind]}.`}
      />
      <div className="ob-acts">
        <Button size="lg" disabled={busy} onClick={() => onAnswer(true)}>
          Yes
        </Button>
        <Button size="lg" disabled={busy} onClick={() => onAnswer(false)}>
          No
        </Button>
      </div>
      <p className="ob-under">Anki is a flashcard app. Vuurtoren works with it or on its own.</p>
      <button
        type="button"
        className="k-link k-link--sm ob-link"
        disabled={busy}
        onClick={onOtherDevice}
      >
        I already use Vuurtoren on another device
        <ArrowRight size={16} aria-hidden />
      </button>
    </>
  );
}
