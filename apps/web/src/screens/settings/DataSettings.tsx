import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { backupFilename } from "@app/db";
import { Button, Dialog, RowLink, useToast } from "@app/ui";
import { errorText } from "../../services/errors.js";
import { saveFile } from "../../saveFile.js";
import { DesktopDataFile } from "../../desktop/DesktopData.js";
import { useServices } from "../../services/context.js";
import { useAppInfo } from "../../shell/AppInfo.js";
import { restoreText, type RestoreSync } from "./restoreText.js";

/** Save a backup file. */
export function downloadBytes(bytes: Uint8Array, filename: string): void {
  saveFile(bytes, filename, "application/vnd.sqlite3");
}

/** The day a backup was made: its name says it (`backupFilename`), else the file's date. */
function madeOn(file: File): Date {
  const [, y, m, d] = /(\d{4})-(\d{2})-(\d{2})/.exec(file.name) ?? [];
  return y ? new Date(Number(y), Number(m) - 1, Number(d)) : new Date(file.lastModified);
}

/** Settings → Data: where the data lives, backup and restore. */
export function DataSettings() {
  const { data } = useAppInfo();
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const services = useServices();
  const status = useQuery({ queryKey: ["sync-status"], queryFn: () => services.syncStatus() });

  if (!data) {
    return (
      <section className="stack" aria-label="Your data">
        <p style={{ margin: 0, color: "var(--ink-muted)" }}>
          This is demo data. Nothing is stored and there is nothing to back up.
        </p>
      </section>
    );
  }

  const download = async (): Promise<void> => {
    setError(null);
    try {
      downloadBytes(await data.admin.exportBackup(), backupFilename());
    } catch (e) {
      setError(errorText(e, "The backup could not be created."));
    }
  };

  const restore = async (): Promise<void> => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      await data.admin.importBackup(new Uint8Array(await pending.arrayBuffer()));
      toast("Backup restored", "Reloading with the restored data.");
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      setError(errorText(e, "The backup could not be restored."));
      setBusy(false);
    }
    setPending(null);
  };

  const device = data.mode === "desktop" ? "computer" : data.mode === "phone" ? "phone" : "browser";
  const place = status.data?.place;
  // Restored data has a new device id. A computer refuses it. A server too, but it lets the device
  // that started the sync go on. Only a device that started it with 0.5.0 or later knows it did.
  const own = place?.code || place?.syncToken;
  const sync: RestoreSync = !place
    ? "none"
    : !own || (status.data?.began && !place.computer)
      ? "keeps"
      : place.computer
        ? "code"
        : "may";
  return (
    <section className="stack" aria-label="Your data">
      <p style={{ margin: 0 }}>
        {data.mode === "desktop"
          ? "Your words, texts and progress are stored in one file on this computer. Only this app sees them."
          : data.mode === "phone"
            ? "Your words, texts and progress are stored on this phone. Only this app sees them."
            : "Your words, texts and progress are stored in this browser. Only this browser on this device sees them."}
      </p>
      {data.mode !== "browser" || (data.persistent && data.persisted === true) ? null : (
        <p className="k-setting-line" role="status">
          {data.persistent
            ? "This browser may delete your data when it runs low on space."
            : "Not saved: this browser cannot store data here, so it disappears when the tab closes."}
        </p>
      )}
      {!data.secure ? (
        <p className="k-setting-line">
          This address doesn&rsquo;t start with https://, so some parts of Vuurtoren don&rsquo;t
          work.
        </p>
      ) : null}
      <div>
        <ul className="k-list">
          <li>
            <RowLink
              label="Make a backup"
              line="It saves your words, texts and progress in one file."
              end={null}
              onOpen={() => void download()}
            />
          </li>
          <li>
            <RowLink
              label="Restore a backup"
              line={`This replaces what is ${device === "browser" ? "in" : "on"} this ${device}.`}
              end={null}
              disabled={busy}
              onOpen={() => fileInput.current?.click()}
            />
          </li>
        </ul>
        <input
          ref={fileInput}
          type="file"
          accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3,application/octet-stream"
          hidden
          aria-label="Backup file"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = "";
            if (f) setPending(f);
          }}
        />
      </div>
      {data.file ? <DesktopDataFile file={data.file} /> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        alert
        title="Replace your data with this backup?"
        description={
          pending && status.data ? restoreText({ made: madeOn(pending), device, sync }) : ""
        }
        look="0.5"
      >
        <div className="row">
          <Button data-dialog-cancel="" onClick={() => setPending(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => void restore()}
            busy={busy}
            disabled={!status.data}
          >
            Replace
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
