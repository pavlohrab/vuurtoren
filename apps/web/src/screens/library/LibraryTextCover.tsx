import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { TextCover, coverKind, type TextCoverProps } from "@app/ui";
import { useServices } from "../../services/context.js";
import { storyCoverUrl } from "../../services/storyCovers.js";
import { storySlugOf } from "../../services/stories.js";
import type { TextListItem } from "../../services/types.js";
import { textHue } from "./coverLine.js";
import { useCoverUrl } from "./useCoverUrl.js";
import "./libraryCover.css";

type LibraryTextCoverProps = Pick<
  TextCoverProps,
  "size" | "showLabel" | "progress" | "look" | "band"
> & {
  text: TextListItem;
  shelf?: boolean;
};

export function LibraryTextCover({ text, shelf, ...props }: LibraryTextCoverProps) {
  const imageUrl = useCoverUrl(text.coverId) ?? storyCoverUrl(storySlugOf(text.sourceRef)) ?? null;
  const artwork = imageUrl ? undefined : text.coverArtwork;
  const mounted = props.look === "mounted";
  const tone = shelf && !imageUrl && !mounted ? "deep" : undefined;
  const finished = useFinished(text.id, mounted);

  return (
    <TextCover
      title={text.title}
      kind={coverKind(text.sourceKind, text.sourceRef)}
      coverage={text.coverage}
      imageUrl={imageUrl}
      finished={finished}
      {...(tone ? { tone, hue: textHue(text.id) } : {})}
      {...(artwork === undefined ? {} : { className: "lib-illustrated-cover" })}
      {...props}
    >
      {artwork !== undefined ? <CoverArtwork artwork={artwork} /> : null}
    </TextCover>
  );
}

/** 90% of the text was seen (S57): a jump to its end finishes nothing. */
export function useFinished(textId: string, enabled: boolean): boolean {
  const services = useServices();
  const finished = useQuery({
    queryKey: ["finishedTexts"],
    queryFn: () => services.finishedTexts(),
    enabled,
  });
  return enabled && (finished.data?.some((f) => f.textId === textId) ?? false);
}

/** One tile of the cover artwork sheets (coverArtwork.ts), inside a `lib-illustrated-cover`. */
export function CoverArtwork({ artwork }: { artwork: number }) {
  const tile = artwork % 12;
  return (
    <span
      aria-hidden
      className="lib-cover-artwork"
      data-sheet={Math.floor(artwork / 12)}
      // The tile's column and row in its sheet; libraryCover.css places it.
      style={{ "--art-col": tile % 4, "--art-row": Math.floor(tile / 4) } as CSSProperties}
    />
  );
}
