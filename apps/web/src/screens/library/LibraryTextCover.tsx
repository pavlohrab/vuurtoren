import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { TextCover, coverKind, type TextCoverProps } from "@app/ui";
import { useServices } from "../../services/context.js";
import { coverPicture, type CoverPicture } from "../../services/storyCovers.js";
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
  const picture = coverPicture(
    useCoverUrl(text.coverId),
    storySlugOf(text.sourceRef),
    text.coverArtwork,
  );
  const mounted = props.look === "mounted";
  const tone = shelf && !picture.imageUrl && !mounted ? "deep" : undefined;
  const finished = useFinishedText(text.id, mounted) !== undefined;

  return (
    <PictureCover
      picture={picture}
      title={text.title}
      kind={coverKind(text.sourceKind, text.sourceRef)}
      coverage={text.coverage}
      finished={finished}
      {...(tone ? { tone, hue: textHue(text.id) } : {})}
      {...props}
    />
  );
}

/**
 * The cover of a story or a daily item where there is no row of Your texts at hand: `textId` is
 * its text once it was opened, for the picture the person chose there.
 */
export function StoryCover({
  slug,
  textId,
  own,
  ...props
}: Omit<TextCoverProps, "imageUrl" | "children" | "className"> & {
  slug: string | null;
  textId: string | null;
  /** A daily item's own artwork. */
  own?: number | undefined;
}) {
  const services = useServices();
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: textId !== null,
  });
  const chosen = useCoverUrl(texts.data?.find((t) => t.id === textId)?.coverId);
  const loading = textId !== null && texts.isPending;
  return (
    <PictureCover picture={coverPicture(loading ? undefined : chosen, slug, own)} {...props} />
  );
}

function PictureCover({
  picture: { imageUrl, artwork, waiting },
  ...props
}: Omit<TextCoverProps, "imageUrl" | "children"> & { picture: CoverPicture }) {
  const className = waiting
    ? "lib-cover-waiting"
    : artwork === undefined
      ? undefined
      : "lib-illustrated-cover";
  return (
    <TextCover {...props} imageUrl={imageUrl} {...(className ? { className } : {})}>
      {artwork === undefined ? null : <CoverArtwork artwork={artwork} />}
    </TextCover>
  );
}

/** The text with when it was finished: 90% of it was seen (S57): a jump to its end finishes nothing. */
export function useFinishedText(textId: string, enabled: boolean) {
  const services = useServices();
  const finished = useQuery({
    queryKey: ["finishedTexts"],
    queryFn: () => services.finishedTexts(),
    enabled,
  });
  return enabled ? finished.data?.find((f) => f.textId === textId) : undefined;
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
