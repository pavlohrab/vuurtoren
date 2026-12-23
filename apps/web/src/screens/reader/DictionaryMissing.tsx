/**
 * One plain line in the word card when this phone has no dictionary yet: meanings and forms then
 * come only from the text, so say where to get it. Nothing on a computer.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { deviceDictionary, packPlace, usePackWanted } from "../../dictionary/device.js";

export function DictionaryMissing() {
  const wanted = usePackWanted();
  const pack = wanted ? deviceDictionary() : null;
  const status = useQuery({
    queryKey: ["dictionary-pack", "status"],
    queryFn: () => pack!.status(),
    enabled: !!pack,
    refetchInterval: (q) => (q.state.data?.installed ? false : 5000),
  });
  if (!pack || !status.data || status.data.installed) return null;
  return (
    <p className="k-hint word-dict-missing">
      {status.data.downloading
        ? "The dictionary is still downloading. Meanings get better once it's here."
        : `No dictionary ${packPlace()} yet. Open `}
      {status.data.downloading ? null : (
        <>
          <Link to="/settings" search={{ section: "reading" }} className="k-link">
            Settings → Reading
          </Link>{" "}
          and press Download the dictionary.
        </>
      )}
    </p>
  );
}
