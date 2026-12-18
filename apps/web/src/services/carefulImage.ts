/** The page photo careful mode sends to the AI provider. */
import type { CarefulPage } from "@app/ai";
import { READ_SIDE } from "../platform/pageScan.js";

/**
 * A picture (a data URL, or a photo chosen on the computer) as a JPEG with a long side of at most
 * 2000 px, the size a scan's photo is read at. A smaller picture keeps its size.
 */
export async function jpegImage(src: Blob | string): Promise<CarefulPage["image"]> {
  const url = typeof src === "string" ? src : URL.createObjectURL(src);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, READ_SIDE / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("The page photo could not be prepared for the AI provider.");
    ctx.drawImage(img, 0, 0, width, height);
    const data = canvas.toDataURL("image/jpeg", 0.85);
    return { mediaType: "image/jpeg", data: data.slice(data.indexOf(",") + 1) };
  } finally {
    if (typeof src !== "string") URL.revokeObjectURL(url);
  }
}
