/**
 * The language data on a phone (Settings → Cards and new words and the end of the welcome): the
 * `dictionary-nl` pack kept on the device gives words their meanings without a server. The APK
 * carries none (it stays small), so this offers the download with its size and shows its
 * progress. It comes from the data host (data.vuurtoren.app, fast through Cloudflare), else from
 * the connected Vuurtoren server (with the device's sync token); the app checks it against
 * packs.json. On
 * Wi-Fi only unless the learner allows mobile data; a download that stopped goes on from where
 * it was. Without it the app keeps working: meanings from cards and the server, stories in
 * full. Renders nothing where the device has no such pack (computers use their bundled
 * language server).
 */
import { ChevronRight } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, SettingRow } from "@app/ui";
import { formatBytes } from "../../format.js";
import {
  type DevicePack,
  deviceDictionary,
  packPlace,
  usePackWanted,
} from "../../dictionary/device.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { studyChanged } from "../../services/studyWrites.js";
import type { AppServices } from "../../services/types.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { SwitchRow } from "./ownSaves.js";
import { useProgressFocus } from "./useProgressFocus.js";

/** "1": the language data may also download over mobile data (per device). */
const MOBILE_DATA_KEY = "vuurtoren-packs-mobile-data";

/** Nothing arrived this long after the download started: say so, with Try again. */
const STALL_MS = 20_000;

/** Offline, as far as the WebView can tell. */
function offline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** The app's own words for a failed download (its messages are plain), else the general text. */
function installError(e: unknown): string {
  if (typeof e === "string" && e) return e;
  if (e instanceof Error && e.message) return e.message;
  return errorText(e);
}

/** Downloads the pack. What exercises can ask goes by it, so their numbers are old afterwards. */
async function download(pack: DevicePack, services: AppServices): Promise<void> {
  try {
    await pack.install((await services.packSource?.()) ?? null);
  } finally {
    studyChanged();
  }
}

/** On mobile data now, as far as the WebView can tell (unknown counts as Wi-Fi). */
function onMobileData(): boolean {
  const c = (navigator as Navigator & { connection?: { type?: string } }).connection;
  return c?.type === "cellular";
}

export function DictionaryPack({
  autoStart = false,
  onlyProblems = false,
}: {
  autoStart?: boolean;
  /** The first-run screens: nothing once it is installed, only the download and its problems. */
  onlyProblems?: boolean;
}) {
  const pack = deviceDictionary();
  const wanted = usePackWanted();
  const services = useServices();
  const qc = useQueryClient();
  const [mobileOk, setMobileOk] = useState(() => readLocal(MOBILE_DATA_KEY) === "1");
  const install = useMutation({
    mutationFn: () => download(pack!, services),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dictionary-pack"] }),
  });
  const status = useQuery({
    queryKey: ["dictionary-pack"],
    queryFn: () => pack!.status(),
    enabled: !!pack,
    // While it downloads, the bytes so far.
    refetchInterval: (q) => (install.isPending || q.state.data?.downloading ? 500 : false),
  });
  // A download that brings nothing for a while (no network, a server that does not answer).
  const [stalled, setStalled] = useState(false);
  const receivedNow = status.data?.received ?? 0;
  const busy = install.isPending || !!status.data?.downloading;
  useEffect(() => {
    if (!busy) return;
    const t = window.setTimeout(() => setStalled(true), STALL_MS);
    return () => {
      window.clearTimeout(t);
      setStalled(false);
    };
  }, [busy, receivedNow]);
  // Back online: the button's words follow.
  const [, setOnline] = useState(0);
  useEffect(() => {
    const on = () => setOnline((n) => n + 1);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  const [pressed, progress] = useProgressFocus();
  const started = useRef(false);
  const waitingForWifi = !mobileOk && onMobileData();
  const missing = status.data && !status.data.installed && !status.data.downloading;
  useEffect(() => {
    if (autoStart && wanted && missing && !waitingForWifi && !offline() && !started.current) {
      started.current = true;
      install.mutate();
    }
  }, [autoStart, wanted, missing, waitingForWifi, install]);

  if (!pack || !status.data) return null;
  const s = status.data;
  // A browser with its language server needs none: nothing to show unless it has one already.
  if (!wanted && !s.installed && !busy) return null;
  if (onlyProblems && s.installed) return null;
  const total = s.download || s.bytes;
  const received = s.received ?? 0;
  const size = formatBytes(total);
  const allowMobile = (ok: boolean) => {
    setMobileOk(ok);
    writeLocal(MOBILE_DATA_KEY, ok ? "1" : null);
  };
  return (
    <section className="stack" aria-labelledby="dict-pack-h" style={{ gap: 8 }}>
      {onlyProblems ? (
        <h3 className="settings-h3" id="dict-pack-h">
          Dictionary {packPlace()}
        </h3>
      ) : (
        <SettingRow
          label={<span id="dict-pack-h">Dictionary {packPlace()}</span>}
          control={
            s.installed ? <span className="k-hint">Installed ({formatBytes(s.bytes)})</span> : null
          }
        />
      )}
      {s.installed ? null : (install.isPending || s.downloading) && !stalled ? (
        <div role="status" className="stack" style={{ gap: 4 }} tabIndex={-1} ref={progress}>
          <span>
            {received > 0
              ? `Downloading the dictionary: ${formatBytes(received)} of ${size}`
              : `Starting the download (${size})…`}
          </span>
          <progress
            className="k-progress"
            max={total || 1}
            value={received}
            aria-label="Dictionary download"
          />
        </div>
      ) : stalled || install.isError || offline() ? (
        <div className="row" role="alert">
          <span className="dict-problem">
            {install.isError
              ? "The dictionary did not download. Check the connection and try again."
              : offline()
                ? "No connection: the dictionary downloads once you are online."
                : "The download is not getting anywhere: check the connection."}
            {install.isError ? (
              <details className="k-disclosure dict-details">
                <summary>
                  <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
                  Technical details
                </summary>
                <div className="k-disclosure-body">
                  <code>{installError(install.error)}</code>
                </div>
              </details>
            ) : null}
          </span>
          <Button
            size="sm"
            onClick={() => {
              setStalled(false);
              pressed();
              install.mutate();
            }}
          >
            Try again
          </Button>
        </div>
      ) : (
        <>
          <p className="k-hint" style={{ margin: 0 }}>
            Meanings of the words you tap, also offline.
          </p>
          {waitingForWifi ? (
            <p className="k-hint" style={{ margin: 0 }}>
              Waiting for Wi-Fi.
            </p>
          ) : null}
          <div className="row">
            <Button
              onClick={() => {
                pressed();
                install.mutate();
              }}
            >
              {received > 0
                ? `Go on with the download (${formatBytes(received)} of ${size})`
                : waitingForWifi
                  ? `Download now on mobile data (~${size})`
                  : `Download the dictionary (~${size})`}
            </Button>
          </div>
        </>
      )}
      {!s.installed && !onlyProblems ? (
        <SwitchRow
          id="packs-mobile-data"
          label="Also download on mobile data"
          checked={mobileOk}
          onChange={allowMobile}
        />
      ) : !s.installed ? (
        <Checkbox checked={mobileOk} onCheckedChange={allowMobile}>
          Also download on mobile data
        </Checkbox>
      ) : null}
    </section>
  );
}

/**
 * Gets the language data by itself: at every start and whenever the phone comes back online, while
 * the pack is missing, on Wi-Fi (or mobile data when allowed). The welcome used to
 * be the only time it started, so a phone that was offline then never had meanings without its
 * computer. Shows nothing; Settings shows the progress.
 */
export function DictionaryPackKeeper() {
  const wanted = usePackWanted();
  const pack = wanted ? deviceDictionary() : null;
  const services = useServices();
  const qc = useQueryClient();
  const running = useRef(false);
  useEffect(() => {
    if (!pack) return;
    const tryNow = async () => {
      if (running.current || offline()) return;
      if (onMobileData() && readLocal(MOBILE_DATA_KEY) !== "1") return;
      running.current = true;
      try {
        const s = await pack.status();
        if (s.installed || s.downloading) return;
        await download(pack, services);
      } catch {
        // Tried again on the next start or when back online.
      } finally {
        running.current = false;
        void qc.invalidateQueries({ queryKey: ["dictionary-pack"] });
      }
    };
    void tryNow();
    window.addEventListener("online", tryNow);
    return () => window.removeEventListener("online", tryNow);
  }, [pack, services, qc]);
  return null;
}
