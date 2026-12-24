/** Your devices → Advanced: the server that prepares texts, and Server status. */
import { Input, SettingRow, Skeleton, Switch } from "@app/ui";
import { type ReactNode, useId, useState } from "react";
import { useBrowserAppAlone } from "../../../platform/canAddTexts.js";
import { ADD_TEXTS_ELSEWHERE } from "../../../services/errors.js";
import { DEFAULT_NLP_URL, standsAloneAt } from "../../../services/liveSettings.js";
import { useAppInfo } from "../../../shell/AppInfo.js";
import { Fold } from "../Fold.js";
import { SavedNote } from "../SavedNote.js";
import { ServerStatus } from "../ServerStatus.js";
import { useSettingsDraft } from "../useSettingsDraft.js";

export function DevicesAdvanced({
  other,
  hint = "Language server address, server status",
}: {
  /** The other places to sync through, while there is no sync. */
  other?: ReactNode;
  hint?: string | undefined;
}) {
  const [opened, setOpened] = useState(false);
  const { form, set, save } = useSettingsDraft();
  const { data } = useAppInfo();
  const alone = useBrowserAppAlone();
  const onServer = useId();
  const [typing, setTyping] = useState(false);
  // The browser app uses no address without http (liveSettings.ts). Not said while it is typed.
  const url = form?.nlpUrl.trim() ?? "";
  const unusable = !typing && url !== "" && url !== DEFAULT_NLP_URL && standsAloneAt(url);
  return (
    <Fold id="advanced" label="Advanced" hint={hint} onOpen={() => setOpened(true)}>
      <div className="stack settings-stack">
        {opened ? other : null}
        <SavedNote status={save.status} error={save.error} />
        {form ? (
          <>
            <div data-setting="nlpUrl">
              <Input
                label="Language server address"
                value={form.nlpUrl}
                hint={
                  alone
                    ? ADD_TEXTS_ELSEWHERE
                    : "The server that reads Dutch grammar and looks up words. Change it only if you run your own."
                }
                onChange={(e) => set({ nlpUrl: e.target.value })}
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                error={unusable ? "Type an address that starts with https://." : undefined}
              />
            </div>
            {data?.mode === "desktop" ? (
              <div data-setting="analyseOnServer">
                <SettingRow
                  htmlFor={onServer}
                  label="Analyze texts on your server"
                  line="This works only when you sync with a Vuurtoren server. If the server can't be reached, this computer analyzes the texts."
                  control={
                    <Switch
                      id={onServer}
                      aria-describedby={`${onServer}-line`}
                      checked={form.analyseOnServer !== false}
                      onCheckedChange={(on) => set({ analyseOnServer: on })}
                    />
                  }
                />
              </div>
            ) : null}
          </>
        ) : (
          <Skeleton style={{ height: 80 }} />
        )}
        <ServerStatus />
      </div>
    </Fold>
  );
}
