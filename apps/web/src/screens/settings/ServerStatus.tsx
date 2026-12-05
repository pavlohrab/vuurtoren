/**
 * Settings > Advanced > Server status: what a self-hoster checks first when something is off.
 * Everything is asked from this browser (so Anki's row is the real answer for this device):
 * the open health endpoints of the api (`/api/health`) and the language server (`<nlp>/health`),
 * the data counters, the AnkiConnect status. scripts/doctor.sh does the same from a shell.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Button, useToast } from "@app/ui";
import { formatBytes } from "../../format.js";
import { useBrowserAppState } from "../../platform/canAddTexts.js";
import { useServices } from "../../services/context.js";
import type { HealthAnswer } from "../../services/types.js";
import { useAppInfo } from "../../shell/AppInfo.js";
import { appVersionLabel } from "../../version.js";

type Tone = "ok" | "warn" | "error" | "pending";

interface ApiHealth {
  authRequired: boolean;
  authMethods?: string[];
}
const DATA_NAMES: Record<string, string> = {
  dictionary: "dictionary",
  sentences: "example sentences",
  translation: "translation model",
  grammarExamples: "grammar examples",
};
/** The data pack that supplies each kind of data (server/nlp packs.py). */
const DATA_PACKS: Record<string, string> = {
  dictionary: "dictionary-nl",
  sentences: "sentences-nl",
  translation: "mt-nl-en",
  grammarExamples: "grammar-examples-nl",
};

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface Row {
  label: string;
  tone: Tone;
  value: string;
  /** Only in the copied status (for a bug report), not on the screen. */
  copyOnly?: boolean;
}

/** The status rows, newest answers first. */
export function ServerStatus() {
  const { data, account, demo } = useAppInfo();
  const appState = useBrowserAppState();
  const quiet = appState === "alone" || appState === "unknown";
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  // The page comes from a Vuurtoren server (its sync place and sign-in).
  const server = Boolean(account);
  // The saved address is in the key: a new one (Settings saves it) is asked again.
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });

  const api = useQuery({
    queryKey: ["server-status", "api"],
    queryFn: () => getJson<ApiHealth>("/api/health"),
    enabled: server,
    retry: false,
  });
  const conn = useQuery({
    queryKey: ["server-status", "connection", settings.data?.nlpUrl ?? ""],
    queryFn: () => services.languageConnection?.() ?? Promise.resolve(null),
    enabled: !demo && settings.isSuccess,
  });
  const lang = useQuery({
    queryKey: [
      "server-status",
      "nlp",
      settings.data?.nlpUrl ?? "",
      conn.data?.where ?? "",
      conn.data?.url ?? "",
    ],
    queryFn: () => services.languageHealth(),
    enabled: !demo && settings.isSuccess && !conn.isPending,
    retry: false,
  });
  const info = useQuery({
    queryKey: ["data-info"],
    queryFn: () => (data ? data.admin.info() : Promise.reject(new Error("no data"))),
    enabled: Boolean(data),
  });
  const anki = useQuery({
    queryKey: ["anki-status"],
    queryFn: () => services.ankiStatus(),
    retry: false,
  });

  const rows: Row[] = [{ label: "Vuurtoren", tone: "ok", value: `${appVersionLabel()} · beta` }];

  if (demo || !data) {
    rows.push({ label: "Your data", tone: "warn", value: "Demo data: nothing is stored." });
  } else {
    const size = info.data
      ? ` · ${formatBytes(info.data.sizeBytes)}, ${info.data.eventCount.toLocaleString()} events`
      : "";
    rows.push(
      data.mode !== "browser"
        ? {
            label: "Your data",
            tone: "ok",
            value: `${data.file?.path ?? (data.mode === "phone" ? "On this phone" : "On this computer")}${size}`,
          }
        : {
            label: "Your data",
            tone: data.persistent && data.persisted !== false ? "ok" : "warn",
            value: `In this browser${data.persistent ? "" : ", in memory only (not saved)"}${size}`,
          },
    );
  }

  if (server) {
    if (api.isPending) rows.push({ label: "Server", tone: "pending", value: "Checking…" });
    else if (api.error) {
      rows.push({ label: "Server", tone: "error", value: `No answer (${why(api.error)})` });
    } else if (api.data) {
      rows.push({ label: "Server", tone: "ok", value: "Sync place and language server" });
      rows.push(
        api.data.authRequired
          ? {
              label: "Sign-in",
              tone: "ok",
              value: `On (${(api.data.authMethods ?? []).join(", ") || "password"})${
                account?.user ? `, signed in as ${account.user}` : ""
              }`,
            }
          : {
              label: "Sign-in",
              tone: "warn",
              value: "Off: anyone who can open this address can use its sync place",
            },
      );
    }
  }

  // The server the calls use; with a synced server, this computer's own is asked apart.
  const h = lang.data;
  const ownAnswer = h?.where === "server" ? h.own : undefined;
  const detail: { url: string; answer: HealthAnswer } | null = !h
    ? null
    : ownAnswer
      ? { url: ownAnswer.url, answer: ownAnswer }
      : { url: h.url, answer: h };
  const nlp = detail?.url.replace(/\/+$/, "") ?? "";
  const detailHealth = detail && "health" in detail.answer ? detail.answer.health : null;
  // Downloads go to this computer's server; a paired server isn't asked without its token.
  const mine = h ? h.where === "here" || h.where === "own" || h.where === "server" : false;

  if (!demo) {
    if (lang.isPending || settings.isPending) {
      if (!quiet) rows.push({ label: "Language server", tone: "pending", value: "Checking…" });
    } else if (lang.error) {
      if (!quiet)
        rows.push({
          label: "Language server",
          tone: "error",
          value: `Not answering (${why(lang.error)})`,
        });
    } else if (h) {
      // The browser app with no server of its own has none to miss.
      const hush = quiet || h.where === "alone";
      const desktop = data?.mode === "desktop";
      const unreachable = (label: string, url: string, e: string): Row => ({
        label,
        tone: "error",
        value: desktop
          ? `Not answering yet (${e})`
          : `Not reachable at ${url.replace(/\/+$/, "") || "(no address)"} (${e})`,
      });
      if (h.where === "server") {
        if ("error" in h) {
          rows.push({
            label: "Server address",
            tone: "error",
            value: `${h.url} (${h.error})`,
            copyOnly: true,
          });
        } else
          rows.push({
            label: "Texts are analysed",
            tone: "ok",
            value: `At ${hostOf(h.url)} · this computer when it can't be reached`,
          });
      }
      const offline =
        data?.mode === "phone" && (h.where === "none" || (h.where === "paired" && "error" in h));
      if (offline) {
        rows.push({
          label: "Texts are analysed",
          tone: "warn",
          value: "Offline: this phone reads without its computer",
        });
        rows.push({ label: "Address", tone: "ok", value: h.url || "(none)", copyOnly: true });
      } else if (detail && "error" in detail.answer) {
        if (!hush)
          rows.push(
            unreachable(
              h.where === "server" ? "Texts are analysed" : "Language server",
              detail.url,
              detail.answer.error,
            ),
          );
      } else if (detailHealth) {
        // SyntaxDot and speech recognition are optional, each with its own row or download.
        const packs = detailHealth.packs;
        const busy = packs?.busy === true;
        const installing: string[] = [];
        const available: string[] = [];
        const absent: string[] = [];
        for (const [k, present] of Object.entries(detailHealth.data ?? {})) {
          if (k === "syntaxdot" || k === "listen") continue;
          const name = DATA_NAMES[k] ?? k;
          const pack = packs?.items[DATA_PACKS[k] ?? ""];
          if (present) continue;
          if (busy && pack && pack.state !== "ok") installing.push(name);
          else if (pack && (pack.state === "missing" || pack.state === "outdated"))
            available.push(name);
          else absent.push(name);
        }
        const updates = Object.entries(DATA_PACKS)
          .filter(
            ([k, pack]) =>
              detailHealth.data?.[k] === true && packs?.items[pack]?.state === "outdated",
          )
          .map(([k]) => DATA_NAMES[k] ?? k);
        const failed = Object.entries(packs?.items ?? {}).filter(([, p]) =>
          p.activity?.startsWith("error"),
        );
        const said = [
          installing.length ? `installing: ${installing.join(", ")}` : "",
          available.length ? `available to download: ${available.join(", ")}` : "",
          absent.length ? `not included: ${absent.join(", ")}` : "",
        ].filter(Boolean);
        // Where texts are analysed: this computer, or a server at an address.
        const down = h.where === "server" && "error" in h;
        const where = `${isLocal(nlp) ? "On this computer" : `At ${hostOf(nlp)}`}${
          down ? ` · ${hostOf(h.url)} can't be reached` : ""
        }`;
        rows.push({
          label:
            h.where === "server" && !down
              ? "This computer's language server"
              : "Texts are analysed",
          tone: installing.length ? "pending" : said.length || failed.length ? "warn" : "ok",
          value: `${where} · version ${detailHealth.version}, ${
            said.length ? said.join("; ") : "all data present"
          }${failed.length ? ` (data pack ${failed.map(([k]) => k).join(", ")} failed)` : ""}`,
        });
        rows.push({ label: "Address", tone: "ok", value: nlp, copyOnly: true });
        if (updates.length)
          rows.push({
            label: "Data updates",
            tone: "ok",
            value: updates.join(", "),
            copyOnly: true,
          });
        if (detailHealth.analyzerVersion)
          rows.push({
            label: "Analysis version",
            tone: "ok",
            value: detailHealth.analyzerVersion,
            copyOnly: true,
          });
        // The sentence structure's parser: SyntaxDot where it runs (Linux), else spaCy's parse.
        if (detailHealth.data && "syntaxdot" in detailHealth.data)
          rows.push({
            label: "Sentence structure",
            tone: detailHealth.syntaxdotError ? "warn" : "ok",
            value: detailHealth.data.syntaxdot
              ? detailHealth.syntaxdotError
                ? `spaCy (SyntaxDot failed: ${detailHealth.syntaxdotError})`
                : "SyntaxDot"
              : `spaCy${isLocal(nlp) ? " (SyntaxDot can be added below on Linux)" : ""}`,
          });
      }
    }
  }

  if (anki.isPending) rows.push({ label: "Anki", tone: "pending", value: "Checking…" });
  else {
    const s = anki.data;
    rows.push({
      label: "Anki",
      tone: s?.connected ? "ok" : "warn",
      value: s?.connected
        ? `Reachable from this browser${s.version ? `, AnkiConnect ${s.version}` : ""}`
        : `Not reachable from this browser (${s?.state ?? why(anki.error)}): see Your words`,
    });
  }

  rows.push(
    window.isSecureContext
      ? { label: "Secure context", tone: "ok", value: "Yes (https or localhost)" }
      : {
          label: "Secure context",
          tone: "error",
          value: "No: plain http on another address; storage and Anki may fail",
        },
  );

  const recheck = () => {
    void qc.invalidateQueries({ queryKey: ["server-status"] });
    void qc.invalidateQueries({ queryKey: ["data-info"] });
    void qc.invalidateQueries({ queryKey: ["anki-status"] });
  };
  const copy = async () => {
    const text = rows.map((r) => `${r.label}: ${r.value}`).join("\n");
    try {
      await navigator.clipboard.writeText(`${text}\nBrowser: ${navigator.userAgent}\n`);
      toast("Status copied");
    } catch {
      toast("Could not copy", "Select the rows and copy them instead.");
    }
  };

  return (
    <section className="server-status" aria-labelledby="server-status-h">
      <div className="server-status-head">
        <h3 id="server-status-h">Server status</h3>
        <div className="server-status-actions">
          <Button size="sm" variant="ghost" onClick={recheck}>
            Check again
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void copy()}>
            Copy
          </Button>
        </div>
      </div>
      <dl className="server-status-list">
        {rows
          .filter((r) => !r.copyOnly)
          .map((r) => (
            <div key={r.label} className="server-status-row" data-tone={r.tone}>
              <dt>
                <span className="server-status-dot" aria-hidden />
                {r.label}
              </dt>
              <dd>{r.value}</dd>
            </div>
          ))}
      </dl>
      {!demo && nlp && mine && detailHealth?.data?.["syntaxdot"] === false ? (
        <SyntaxDotDownload
          nlp={nlp}
          onDone={() => void qc.invalidateQueries({ queryKey: ["server-status", "nlp"] })}
        />
      ) : null}
      {/* Speaking listens on your own computer only, never on a hosted server. */}
      {!demo && nlp && mine && isLocal(nlp) && detailHealth?.data?.["listen"] === false ? (
        <SpeakingDownload
          nlp={nlp}
          onDone={() => void qc.invalidateQueries({ queryKey: ["server-status", "nlp"] })}
        />
      ) : null}
    </section>
  );
}

interface SyntaxDotStatus {
  supported: boolean;
  installed: boolean;
  state: "idle" | "downloading" | "done" | "failed";
  step: string;
  received: number;
  error: string | null;
}

/**
 * SX4: on a Linux computer, SyntaxDot (the better sentence structure) comes from here instead
 * of four commands in the install guide. Elsewhere it can't run, and this says nothing.
 */
export function SyntaxDotDownload({ nlp, onDone }: { nlp: string; onDone: () => void }) {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ["server-status", "syntaxdot", nlp],
    queryFn: () => getJson<SyntaxDotStatus>(`${nlp}/admin/syntaxdot`),
    retry: false,
    refetchInterval: (q) => (q.state.data?.state === "downloading" ? 2000 : false),
  });
  const s = status.data;
  const done = s?.state === "done" || s?.installed;
  useEffect(() => {
    if (done) onDone();
  }, [done, onDone]);
  if (!s?.supported || s.installed) return null;
  const start = async () => {
    const r = await fetch(`${nlp}/admin/syntaxdot`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (r.ok) qc.setQueryData(["server-status", "syntaxdot", nlp], await r.json());
  };
  return (
    <div className="syntaxdot-download stack" style={{ gap: 6 }}>
      {s.state === "downloading" ? (
        <p className="k-hint" role="status" style={{ margin: 0 }}>
          Downloading {s.step || "SyntaxDot"}… {formatBytes(s.received)}
        </p>
      ) : (
        <>
          <p className="k-hint" style={{ margin: 0 }}>
            SyntaxDot gets the sentence structure right more often than spaCy. It runs on this
            computer. The download is about 250 MB, 620 MB unpacked.
          </p>
          <div className="row">
            <Button size="sm" onClick={() => void start()}>
              Download SyntaxDot
            </Button>
          </div>
        </>
      )}
      {s.state === "failed" && s.error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {s.error}
        </p>
      ) : null}
    </div>
  );
}

const hostOf = (url: string): string => {
  try {
    return new URL(url, location.href).host;
  } catch {
    return url;
  }
};

/** The language server runs on this computer (the desktop app's helper). */
function isLocal(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url, location.href).hostname);
  } catch {
    return false;
  }
}

interface PackItem {
  state: string;
  activity: string | null;
}

/**
 * Speaking ("Say this sentence") needs speech recognition, the asr-nl pack (about 94 MB). Nobody
 * gets it unasked: this fetches it on this computer's language server when you turn it on.
 */
function SpeakingDownload({ nlp, onDone }: { nlp: string; onDone: () => void }) {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ["server-status", "packs", nlp],
    queryFn: () => getJson<{ items: Record<string, PackItem> }>(`${nlp}/admin/packs`),
    retry: false,
    refetchInterval: (q) => (q.state.data?.items["asr-nl"]?.activity ? 2000 : false),
  });
  const item = status.data?.items["asr-nl"];
  const done = item?.state === "ok";
  useEffect(() => {
    if (done) onDone();
  }, [done, onDone]);
  if (!item || done) return null;
  const busy = !!item.activity && !item.activity.startsWith("error");
  const start = async () => {
    const r = await fetch(`${nlp}/admin/packs/asr-nl`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (r.ok) qc.setQueryData(["server-status", "packs", nlp], await r.json());
  };
  return (
    <div className="syntaxdot-download stack" style={{ gap: 6 }}>
      {busy ? (
        <p className="k-hint" role="status" style={{ margin: 0 }}>
          Downloading speech recognition…
        </p>
      ) : (
        <>
          <p className="k-hint" style={{ margin: 0 }}>
            Saying sentences out loud works on the phone. On a computer it isn&rsquo;t ready yet.
          </p>
          <div className="row">
            {/* Off until after the release (SPEAK-DESK in the plan); start() stays for then. */}
            <Button size="sm" disabled onClick={() => void start()}>
              Turn on speaking
            </Button>
          </div>
        </>
      )}
      {item.activity?.startsWith("error") ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {item.activity.slice("error: ".length)}
        </p>
      ) : null}
    </div>
  );
}
