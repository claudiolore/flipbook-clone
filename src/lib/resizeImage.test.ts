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
  it("riduce il lato lungo a MAX_EDGE mantenendo le proporzioni", async () => {
    const { drawImage } = stubCanvas();
    stubBitmap(3200, 1600);
    const file = new File(["x"], "foto.jpg", { type: "image/jpeg" });

    const draft = await fileToPhotoDraft(file);

    // 3200x1600 -> lato lungo a 1600, proporzioni intatte
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 800);
    expect(draft.mimeType).toBe("image/jpeg");
    expect(draft.name).toBe("foto.jpg");
    expect(draft.dataBase64).toBe("QUJD");
    const canvas = document.querySelector("canvas");
    expect(canvas).toBeNull(); // il canvas è di lavoro, non finisce nel documento
  });

  it("non ingrandisce un'immagine più piccola del limite", async () => {
    const { drawImage } = stubCanvas();
    stubBitmap(400, 300);
    const draft = await fileToPhotoDraft(new File(["x"], "p.png", { type: "image/png" }));
    // sotto MAX_EDGE le dimensioni originali restano invariate, nessun ingrandimento
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 400, 300);
    expect(draft.previewUrl.startsWith("data:image/jpeg")).toBe(true);
  });

  it("dà un nome all'immagine incollata, che di suo non ce l'ha", async () => {
    stubCanvas();
    stubBitmap(100, 100);
    const draft = await fileToPhotoDraft(new File(["x"], "", { type: "image/png" }));
    expect(draft.name).toBe("immagine incollata");
  });

  it("rifiuta un formato non supportato prima di toccare il canvas", async () => {
    stubBitmap(100, 100);
    const file = new File(["x"], "a.gif", { type: "image/gif" });
    await expect(fileToPhotoDraft(file)).rejects.toThrow(/PNG, JPEG o WebP/);
  });

  it("espone il limite e i formati come costanti", () => {
    expect(MAX_EDGE).toBe(1600);
    expect(ALLOWED_TYPES).toContain("image/webp");
  });
});
