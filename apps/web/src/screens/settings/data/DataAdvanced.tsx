/** Settings → Data → Advanced: new versions, installing the app and the speed report. */
import { useState } from "react";
import { Button, useToast } from "@app/ui";
import { speedReport } from "../../../perf/speed.js";
import { InstallApp } from "../../../pwa/PwaControls.js";
import { UpdateSetting } from "../../library/UpdateCard.js";
import { Fold } from "../Fold.js";

/** How long the start took and the slowest calls (perf/speed.ts), to copy into feedback. */
function SpeedReport() {
  const [text, setText] = useState<string | null>(null);
  const toast = useToast();
  return (
    <section className="stack" style={{ gap: 6 }}>
      <span className="k-label">Speed report</span>
      <p className="k-hint" style={{ margin: 0 }}>
        How long the app takes to start and which steps are slow.
      </p>
      <div className="row" style={{ gap: 8 }}>
        <Button size="sm" onClick={() => setText(speedReport())}>
          {text ? "Refresh" : "Show"}
        </Button>
        {text ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void navigator.clipboard
                .writeText(text)
                .then(() => toast("Copied"))
                .catch(() => toast("Could not copy", "Select the text and copy it."))
            }
          >
            Copy
          </Button>
        ) : null}
      </div>
      {text ? (
        <pre style={{ fontSize: 12, overflowX: "auto", whiteSpace: "pre", margin: 0 }}>{text}</pre>
      ) : null}
    </section>
  );
}

export function DataAdvanced() {
  return (
    <Fold id="advanced" label="Advanced" hint="Updates, install the app, speed report">
      <div className="stack settings-stack">
        <UpdateSetting />
        <InstallApp />
        <SpeedReport />
      </div>
    </Fold>
  );
}
