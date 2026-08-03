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
  initialQuery: parentId ? null : "rome",
  style: "illustration",
  sourcePhoto: null,
  width: 1280,
  height: 720,
});

function withPages(ids: string[], currentIndex = ids.length - 1): BookState {
  return { ...initialBookState, pages: ids.map((id, i) => page(id, i ? ids[i - 1] : null)), currentIndex };
}

describe("bookReducer", () => {
  it("generation-started sets the message and clears the previous error", () => {
    const state = bookReducer(
      { ...initialBookState, error: "old error" },
      { type: "generation-started", message: "Drawing…" },
    );
    expect(state.loading).toBe("Drawing…");
    expect(state.error).toBeNull();
  });

  it("a first page wipes the previous history", () => {
    const state = bookReducer(withPages(["a", "b", "c"]), {
      type: "first-page-loaded",
      page: page("z"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["z"]);
    expect(state.currentIndex).toBe(0);
    expect(state.loading).toBeNull();
  });

  it("a child page is appended at the end when we are on the last one", () => {
    const state = bookReducer(withPages(["a", "b"]), {
      type: "child-page-loaded",
      page: page("c", "b"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(state.currentIndex).toBe(2);
  });

  it("digging from a non-terminal page cuts the future away", () => {
    const state = bookReducer(withPages(["a", "b", "c", "d"], 1), {
      type: "child-page-loaded",
      page: page("x", "b"),
    });
    expect(state.pages.map((p) => p.id)).toEqual(["a", "b", "x"]);
    expect(state.currentIndex).toBe(2);
  });

  it("generation-failed keeps the state and shows the error", () => {
    const draft = { dataBase64: "AAA", mimeType: "image/jpeg", name: "f.jpg", previewUrl: "data:" };
    const before = { ...withPages(["a", "b"]), photo: draft, photoAsIs: true };
    const state = bookReducer(
      { ...before, loading: "Digging…" },
      { type: "generation-failed", message: "Gemini said no." },
    );
    expect(state.pages).toEqual(before.pages);
    expect(state.currentIndex).toBe(before.currentIndex);
    expect(state.loading).toBeNull();
    expect(state.error).toBe("Gemini said no.");
    // the photo survives: you retry without uploading it again
    expect(state.photo).toBe(draft);
    expect(state.photoAsIs).toBe(true);
  });

  it("error-dismissed turns the error off and leaves the rest alone", () => {
    const before = { ...withPages(["a", "b"]), error: "Gemini said no." };
    const state = bookReducer(before, { type: "error-dismissed" });
    expect(state.error).toBeNull();
    expect(state.pages).toEqual(before.pages);
    expect(state.currentIndex).toBe(before.currentIndex);
  });

  it("navigate accepts only indices within the bounds", () => {
    const before = withPages(["a", "b", "c"]);
    expect(bookReducer(before, { type: "navigate", index: 0 }).currentIndex).toBe(0);
    expect(bookReducer(before, { type: "navigate", index: 9 }).currentIndex).toBe(2);
    expect(bookReducer(before, { type: "navigate", index: -3 }).currentIndex).toBe(2);
  });

  it("the photo carries the 'as is' switch, which resets when the photo is cleared", () => {
    const draft = { dataBase64: "AAA", mimeType: "image/jpeg", name: "f.jpg", previewUrl: "data:" };
    let state = bookReducer(initialBookState, { type: "photo-selected", photo: draft });
    state = bookReducer(state, { type: "photo-as-is-toggled", value: true });
    expect(state.photoAsIs).toBe(true);
    state = bookReducer(state, { type: "photo-cleared" });
    expect(state.photo).toBeNull();
    expect(state.photoAsIs).toBe(false);
  });

  it("reset goes back to the initial state", () => {
    expect(bookReducer(withPages(["a", "b"]), { type: "reset" })).toEqual(initialBookState);
  });
});

describe("selectors", () => {
  it("the tour wants at least two pages and no generation in flight", () => {
    expect(canStartTour(initialBookState)).toBe(false);
    expect(canStartTour(withPages(["a"]))).toBe(false);
    expect(canStartTour(withPages(["a", "b"]))).toBe(true);
    expect(canStartTour({ ...withPages(["a", "b"]), loading: "…" })).toBe(false);
  });

  it("the tour uses the chain up to the current page, not past it", () => {
    expect(chainUpTo(withPages(["a", "b", "c"], 1))).toEqual(["a", "b"]);
  });
});
