import type { CSSProperties } from "react";
import { TextCover, coverKind, type TextCoverProps } from "@app/ui";
import { storyCoverUrl } from "../../services/storyCovers.js";
import { storySlugOf } from "../../services/stories.js";
import type { TextListItem } from "../../services/types.js";
import { textHue } from "./coverLine.js";
import { useCoverUrl } from "./useCoverUrl.js";
import "./libraryCover.css";

type LibraryTextCoverProps = Pick<TextCoverProps, "size" | "showLabel" | "progress"> & {
  text: TextListItem;
  shelf?: boolean;
};

export function LibraryTextCover({ text, shelf, ...props }: LibraryTextCoverProps) {
  const imageUrl = useCoverUrl(text.coverId) ?? storyCoverUrl(storySlugOf(text.sourceRef)) ?? null;
  const artwork = imageUrl ? undefined : text.coverArtwork;
  const tone = shelf && !imageUrl ? "deep" : undefined;

  return (
    <TextCover
      title={text.title}
      kind={coverKind(text.sourceKind, text.sourceRef)}
      coverage={text.coverage}
      imageUrl={imageUrl}
      {...(tone ? { tone, hue: textHue(text.id) } : {})}
      {...(artwork === undefined ? {} : { className: "lib-illustrated-cover" })}
      {...props}
    >
      {artwork !== undefined ? <CoverArtwork artwork={artwork} /> : null}
    </TextCover>
  );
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
