import { Button } from "@app/ui";
import { applyUpdate, iosBrowser, promptInstall, usePwa } from "./pwa.js";

/** "A new version is ready — Reload", shown once a new service worker is waiting. */
export function UpdateBanner() {
  const { updateReady } = usePwa();
  if (!updateReady) return null;
  return (
    <div role="status" className="k-toast pwa-update">
      <span>A new version is ready</span>
      <Button variant="primary" size="sm" onClick={applyUpdate}>
        Reload
      </Button>
    </div>
  );
}

/** Settings → Advanced: install Vuurtoren as an app, when the browser offers it. */
export function InstallApp() {
  const { canInstall } = usePwa();
  if (iosBrowser()) return <IosInstall />;
  if (!canInstall) return null;
  return (
    <div className="settings-field">
      <span className="k-label">Install Vuurtoren</span>
      <p className="k-hint">
        Opens Vuurtoren in its own window, with an icon in your app menu, and starts without a
        connection.
      </p>
      <div>
        <Button onClick={() => void promptInstall()}>Install app</Button>
      </div>
    </div>
  );
}

/** IOS7: Safari has no install button; the steps, and why it matters for your data. */
export function IosInstall({ onDismiss }: { onDismiss?: () => void }) {
  return (
    <div className="settings-field ios-install">
      <span className="k-label">Add Vuurtoren to your Home Screen</span>
      <p className="k-hint">
        Tap Share, then Add to Home Screen. It then opens full screen, and Safari keeps your words
        and texts: in the browser it may clear them after seven days without a visit. Sync keeps a
        copy too.
      </p>
      {onDismiss ? (
        <div>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
        </div>
      ) : null}
    </div>
  );
}
