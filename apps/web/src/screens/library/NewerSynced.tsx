/**
 * Says that a newer Vuurtoren synced to this device (`newerSynced`). A note on Today, a hint
 * line in Settings. It goes by itself after an update, so it has no button.
 */
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";

export function NewerSynced({ as }: { as: "note" | "hint" }) {
  const services = useServices();
  const newer = useQuery({ queryKey: ["sync", "newer"], queryFn: () => services.newerSynced() });
  if (!newer.data) return null;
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
