/** Settings → Data → Advanced. */
import { useState } from "react";
import { Button, Input, Skeleton, useToast } from "@app/ui";
import { speedReport } from "../../../perf/speed.js";
import { useBrowserAppAlone } from "../../../platform/canAddTexts.js";
import { InstallApp } from "../../../pwa/PwaControls.js";
import { ADD_TEXTS_ELSEWHERE } from "../../../services/errors.js";
import { useAppInfo } from "../../../shell/AppInfo.js";
import { UpdateSetting } from "../../library/UpdateCard.js";
import { SavedNote } from "../SavedNote.js";
import { ServerStatus } from "../ServerStatus.js";
import { useSettingsDraft } from "../useSettingsDraft.js";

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
  const { form, set, save } = useSettingsDraft();
  const { data } = useAppInfo();
  const alone = useBrowserAppAlone();
  if (!form) return <Skeleton style={{ height: 160 }} />;
  return (
    <div className="stack settings-stack">
      <SavedNote status={save.status} error={save.error} />
      <SpeedReport />
      {data?.mode === "desktop" ? (
        <label className="settings-check">
          <input
            type="checkbox"
            checked={form.analyseOnServer !== false}
            onChange={(e) => set({ analyseOnServer: e.target.checked })}
          />
          <span>
            Analyze texts on your server
            <small>
              When you sync with a Vuurtoren server. If it can't be reached, this computer does it.
            </small>
          </span>
        </label>
      ) : null}
      <Input
        label="Language server address"
        value={form.nlpUrl}
        hint={
          alone
            ? ADD_TEXTS_ELSEWHERE
            : "The server that reads Dutch grammar and looks up words. Change it only if you run your own."
        }
        onChange={(e) => set({ nlpUrl: e.target.value })}
      />
      <Input
        label="AnkiConnect address"
        value={form.ankiUrl}
        hint="Where Anki listens on this computer (the AnkiConnect add-on)."
        onChange={(e) => set({ ankiUrl: e.target.value })}
      />
      <Input
        label="AnkiConnect key"
        type="password"
        value={form.ankiKey ?? ""}
        hint="Only if you set a key in the AnkiConnect add-on."
        // Named and empty, so the stored key is taken away.
        onChange={(e) => set({ ankiKey: e.target.value })}
      />
      <ServerStatus />
      <UpdateSetting />
      <InstallApp />
    </div>
  );
}
