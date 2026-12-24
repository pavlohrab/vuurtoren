/** Whether what needs the AI provider waits for a connection, on Talk and Write with AI. */
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { micPlace } from "../platform/index.js";
import { useServices } from "../services/context.js";

const onlineChange = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};

/** An AI on this computer (Ollama, LM Studio) answers without a connection. */
function onThisComputer(url: string): boolean {
  try {
    return /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\])$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function useAIWaits(): boolean {
  const services = useServices();
  const online = useSyncExternalStore(onlineChange, () => navigator.onLine);
  const settings = useQuery({
    queryKey: ["ai-settings"],
    queryFn: () => services.getAISettings(),
    enabled: !online,
  });
  return !online && !onThisComputer(settings.data?.baseUrl ?? "");
}

/** Where earlier talks are saved, in this device's words. */
export function savedPlace(): string {
  const place = micPlace();
  if (place === "phone") return "on this phone";
  return place === "browser" ? "in this browser" : "on this computer";
}
