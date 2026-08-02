import { describe, expect, it } from "vitest";
import type { Page } from "../types";
import {
  bookReducer,
  canStartTour,
  chainUpTo,
  initialBookState,
  type BookState,
} from "./bookReducer";

const page = (id: string, parentId: string | null = null): Page => ({
  id,
  imageUrl: `/api/asset/${id}`,
  parentId,
  parentClick: parentId ? { x: 0.5, y: 0.5 } : null,
  initialQuery: parentId ? null : "roma",
  style: "illustration",
  sourcePhoto: null,
  width: 1280,
  height: 720,
});

function withPages(ids: string[], currentIndex = ids.length - 1): BookState {
  return { ...initialBookState, pages: ids.map((id, i) => page(id, i ? ids[i - 1] : null)), currentIndex };
}

describe("bookReducer", () => {
  it("generation-started mette il messaggio e pulisce l'errore precedente", () => {
    const state = bookReducer(
      { ...initialBookState, error: "vecchio errore" },
      { type: "generation-started", message: "Sto disegnando…" },
    );
    expect(state.loading).toBe("Sto disegnando…");
    expect(state.error).toBeNull();
  });

  it("una prima pagina azzera la cronologia precedente", () => {
    const state = bookReducer(withPages(["a", "b", "c"]), {
      type: "first-page-loaded",
      page: page("z"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["z"]);
    expect(state.currentIndex).toBe(0);
    expect(state.loading).toBeNull();
  });

  it("una pagina figlia si accoda in fondo quando siamo sull'ultima", () => {
    const state = bookReducer(withPages(["a", "b"]), {
      type: "child-page-loaded",
      page: page("c", "b"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(state.currentIndex).toBe(2);
  });

  it("scavare da una pagina non terminale taglia il futuro", () => {
    const state = bookReducer(withPages(["a", "b", "c", "d"], 1), {
      type: "child-page-loaded",
      page: page("x", "b"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["a", "b", "x"]);
    expect(state.currentIndex).toBe(2);
  });

  it("generation-failed conserva lo stato e mostra l'errore", () => {
    const draft = { dataBase64: "AAA", mimeType: "image/jpeg", name: "f.jpg", previewUrl: "data:" };
    const before = { ...withPages(["a", "b"]), photo: draft, photoAsIs: true };
    const state = bookReducer(
      { ...before, loading: "Sto scavando…" },
      { type: "generation-failed", message: "Gemini ha detto no." },
    );
    expect(state.pages).toEqual(before.pages);
    expect(state.currentIndex).toBe(before.currentIndex);
    expect(state.loading).toBeNull();
    expect(state.error).toBe("Gemini ha detto no.");
    // la foto sopravvive: si ritenta senza ricaricarla
    expect(state.photo).toBe(draft);
    expect(state.photoAsIs).toBe(true);
  });

  it("error-dismissed spegne l'errore e non tocca il resto", () => {
    const before = { ...withPages(["a", "b"]), error: "Gemini ha detto no." };
    const state = bookReducer(before, { type: "error-dismissed" });
    expect(state.error).toBeNull();
    expect(state.pages).toEqual(before.pages);
    expect(state.currentIndex).toBe(before.currentIndex);
  });

  it("navigate accetta solo indici dentro i limiti", () => {
    const before = withPages(["a", "b", "c"]);
    expect(bookReducer(before, { type: "navigate", index: 0 }).currentIndex).toBe(0);
    expect(bookReducer(before, { type: "navigate", index: 9 }).currentIndex).toBe(2);
    expect(bookReducer(before, { type: "navigate", index: -3 }).currentIndex).toBe(2);
  });

  it("la foto porta con sé lo switch 'così com'è', che si azzera al reset della foto", () => {
    const draft = { dataBase64: "AAA", mimeType: "image/jpeg", name: "f.jpg", previewUrl: "data:" };
    let state = bookReducer(initialBookState, { type: "photo-selected", photo: draft });
    state = bookReducer(state, { type: "photo-as-is-toggled", value: true });
    expect(state.photoAsIs).toBe(true);
    state = bookReducer(state, { type: "photo-cleared" });
    expect(state.photo).toBeNull();
    expect(state.photoAsIs).toBe(false);
  });

  it("reset riporta allo stato iniziale", () => {
    expect(bookReducer(withPages(["a", "b"]), { type: "reset" })).toEqual(initialBookState);
  });
});

describe("selettori", () => {
  it("il tour vuole almeno due pagine e nessuna generazione in corso", () => {
    expect(canStartTour(initialBookState)).toBe(false);
    expect(canStartTour(withPages(["a"]))).toBe(false);
    expect(canStartTour(withPages(["a", "b"]))).toBe(true);
    expect(canStartTour({ ...withPages(["a", "b"]), loading: "…" })).toBe(false);
  });

  it("il tour usa la catena fino alla pagina corrente, non oltre", () => {
    expect(chainUpTo(withPages(["a", "b", "c"], 1))).toEqual(["a", "b"]);
  });
});
