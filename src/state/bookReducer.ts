import type { Page, PhotoDraft } from "../types";

export interface BookState {
  pages: Page[];
  currentIndex: number;
  /** messaggio da mostrare durante la generazione, null se ferma */
  loading: string | null;
  error: string | null;
  photo: PhotoDraft | null;
  photoAsIs: boolean;
}

export const initialBookState: BookState = {
  pages: [],
  currentIndex: -1,
  loading: null,
  error: null,
  photo: null,
  photoAsIs: false,
};

export type BookAction =
  | { type: "generation-started"; message: string }
  | { type: "first-page-loaded"; page: Page }
  | { type: "child-page-loaded"; page: Page }
  | { type: "generation-failed"; message: string }
  | { type: "navigate"; index: number }
  | { type: "photo-selected"; photo: PhotoDraft }
  | { type: "photo-cleared" }
  | { type: "photo-as-is-toggled"; value: boolean }
  | { type: "error-dismissed" }
  | { type: "reset" };

function clamp(index: number, length: number): number {
  if (length === 0) return -1;
  if (index < 0) return length - 1;
  return Math.min(index, length - 1);
}

export function bookReducer(state: BookState, action: BookAction): BookState {
  switch (action.type) {
    case "generation-started":
      return { ...state, loading: action.message, error: null };

    case "first-page-loaded":
      // aprire un tema nuovo tronca tutto quello che c'era prima
      return { ...state, pages: [action.page], currentIndex: 0, loading: null, error: null };

    case "child-page-loaded": {
      // si scava sempre dalla pagina corrente: ciò che veniva dopo non è più
      // raggiungibile da questa catena e va tagliato
      const pages = [...state.pages.slice(0, state.currentIndex + 1), action.page];
      return { ...state, pages, currentIndex: pages.length - 1, loading: null, error: null };
    }

    case "generation-failed":
      return { ...state, loading: null, error: action.message };

    case "navigate":
      return { ...state, currentIndex: clamp(action.index, state.pages.length) };

    case "photo-selected":
      return { ...state, photo: action.photo, error: null };

    case "photo-cleared":
      return { ...state, photo: null, photoAsIs: false };

    case "photo-as-is-toggled":
      return { ...state, photoAsIs: action.value };

    case "error-dismissed":
      return { ...state, error: null };

    case "reset":
      return initialBookState;
  }
}

export function canStartTour(state: BookState): boolean {
  return state.currentIndex >= 1 && state.loading === null;
}

/** Gli id da mandare al tour: la catena percorsa fino alla pagina attiva. */
export function chainUpTo(state: BookState): string[] {
  return state.pages.slice(0, state.currentIndex + 1).map((page) => page.id);
}
