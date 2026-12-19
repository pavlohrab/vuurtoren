import { afterEach, describe, expect, it, vi } from "vitest";
import { jpegImage } from "./carefulImage.js";

/** Pictures that decode at `width`×`height`, and the canvases they are drawn on. */
function fakePictures(width: number, height: number) {
  const drawn: { w: number; h: number; type: string }[] = [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = width;
      naturalHeight = height;
      decode = async () => {};
    },
  );
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    if (tag !== "canvas") return create(tag);
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
    canvas.getContext = (() => ({
      drawImage: (_img: unknown, _x: number, _y: number, w: number, h: number) =>
        drawn.push({ w, h, type: "" }),
    })) as never;
    canvas.toDataURL = (type?: string) => {
      drawn[drawn.length - 1]!.type = type ?? "";
      return "data:image/jpeg;base64,SKVF";
    };
    return canvas;
  });
  return drawn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("careful mode's page photo", () => {
  it("a large photo is sent as a JPEG with a long side of 2000 px", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:page");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const drawn = fakePictures(3000, 4000);
    const image = await jpegImage(new File(["x"], "page.png", { type: "image/png" }));
    expect(image).toEqual({ mediaType: "image/jpeg", data: "SKVF" });
    expect(drawn).toEqual([{ w: 1500, h: 2000, type: "image/jpeg" }]);
    expect(revoke).toHaveBeenCalledWith("blob:page");
  });

  it("a smaller picture keeps its size", async () => {
    const drawn = fakePictures(1000, 1400);
    await jpegImage("data:image/webp;base64,UklG");
    expect(drawn).toEqual([{ w: 1000, h: 1400, type: "image/jpeg" }]);
  });
});
