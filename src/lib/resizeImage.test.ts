import { afterEach, describe, expect, it, vi } from "vitest";
import { ALLOWED_TYPES, MAX_EDGE, fileToPhotoDraft } from "./resizeImage";

function stubCanvas() {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/jpeg;base64,QUJD",
  );
  return { drawImage };
}

function stubBitmap(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn().mockResolvedValue({ width, height, close } as unknown as ImageBitmap),
  );
  return { close };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fileToPhotoDraft", () => {
  it("shrinks the long edge to MAX_EDGE keeping the proportions", async () => {
    const { drawImage } = stubCanvas();
    stubBitmap(3200, 1600);
    const file = new File(["x"], "photo.jpg", { type: "image/jpeg" });

    const draft = await fileToPhotoDraft(file);

    // 3200x1600 -> long edge to 1600, proportions intact
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 800);
    expect(draft.mimeType).toBe("image/jpeg");
    expect(draft.name).toBe("photo.jpg");
    expect(draft.dataBase64).toBe("QUJD");
    const canvas = document.querySelector("canvas");
    expect(canvas).toBeNull(); // the canvas is scratch work, it never enters the document
  });

  it("does not enlarge an image smaller than the limit", async () => {
    const { drawImage } = stubCanvas();
    stubBitmap(400, 300);
    const draft = await fileToPhotoDraft(new File(["x"], "p.png", { type: "image/png" }));
    // below MAX_EDGE the original dimensions stay untouched, no enlargement
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 400, 300);
    expect(draft.previewUrl.startsWith("data:image/jpeg")).toBe(true);
  });

  it("gives a name to the pasted image, which has none of its own", async () => {
    stubCanvas();
    stubBitmap(100, 100);
    const draft = await fileToPhotoDraft(new File(["x"], "", { type: "image/png" }));
    expect(draft.name).toBe("pasted image");
  });

  it("refuses an unsupported format before touching the canvas", async () => {
    stubBitmap(100, 100);
    const file = new File(["x"], "a.gif", { type: "image/gif" });
    await expect(fileToPhotoDraft(file)).rejects.toThrow(/PNG, JPEG or WebP/);
  });

  it("exposes the limit and the formats as constants", () => {
    expect(MAX_EDGE).toBe(1600);
    expect(ALLOWED_TYPES).toContain("image/webp");
  });
});
