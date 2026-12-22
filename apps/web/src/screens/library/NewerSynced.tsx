/**
 * Says that a newer Vuurtoren synced to this device (`SyncStatus.newer`). A note on Read, a hint
 * line in Settings. It goes by itself after an update, so it has no button.
 */
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";

export function NewerSynced({ as }: { as: "note" | "hint" }) {
  const services = useServices();
  const status = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  if (!status.data?.newer) return null;
  const text = "A newer Vuurtoren synced to this device. Update to see the same numbers.";
  return as === "note" ? (
    <div className="banner" role="note">
      <span>{text}</span>
    </div>
  ) : (
    <p className="k-hint" style={{ margin: 0 }}>
      {text}
    </p>
  );
}
