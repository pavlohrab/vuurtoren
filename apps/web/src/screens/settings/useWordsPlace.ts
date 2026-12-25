import { wordsHere } from "@app/core";
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";

/** Where the person's words are, or null while that is not known: then nothing about either shows. */
export function useWordsPlace(): "vuurtoren" | "anki" | null {
  const services = useServices();
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
  });
  if (profile.data === undefined) return null;
  return wordsHere(profile.data) ? "vuurtoren" : "anki";
}
