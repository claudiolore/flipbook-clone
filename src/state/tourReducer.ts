import type { Clip, TourJob, TourStatus } from "../types";

export interface TourState {
  tourId: string | null;
  clips: Clip[];
  /** clip in riproduzione */
  index: number;
  status: TourStatus | "idle";
  /** il job non esiste più lato server: nessuna clip arriverà mai più */
  gone: boolean;
  speed: number;
}

export const initialTourState: TourState = {
  tourId: null,
  clips: [],
  index: 0,
  status: "idle",
  gone: false,
  speed: 2,
};

export type TourAction =
  | { type: "started"; job: TourJob }
  | { type: "polled"; job: TourJob }
  | { type: "gone" }
  | { type: "clip-broken" }
  | { type: "clip-ended" }
  | { type: "speed"; value: number }
  | { type: "closed" };

export function tourReducer(state: TourState, action: TourAction): TourState {
  switch (action.type) {
    case "started":
      return {
        ...state,
        tourId: action.job.tourId,
        clips: action.job.clips,
        status: action.job.status,
        index: 0,
        gone: false,
      };

    case "polled":
      return { ...state, clips: action.job.clips, status: action.job.status };

    case "gone":
      return { ...state, gone: true };

    case "clip-broken": {
      // la clip risulta pronta al server ma il suo buffer è uscito dalla memoria:
      // il <video> non carica e onEnded non scatterà mai, quindi lo diciamo
      const clips = state.clips.map((clip, i) =>
        i === state.index
          ? { ...clip, status: "error" as const, error: "la clip non è più in memoria del server" }
          : clip,
      );
      return { ...state, clips };
    }

    case "clip-ended":
      return { ...state, index: state.index + 1 };

    case "speed":
      return { ...state, speed: Math.min(4, Math.max(1, action.value)) };

    case "closed":
      return initialTourState;
  }
}

export type PlaybackView =
  | { kind: "playing"; clip: Clip; next: Clip | null }
  | { kind: "waiting"; message: string }
  | { kind: "ended" };

const GONE_MESSAGE =
  "Il video non è più disponibile: il server potrebbe essere ripartito. " +
  "Chiudi e premi di nuovo Video: le clip ancora in memoria verranno riusate.";

export function playbackView(state: TourState): PlaybackView {
  if (state.clips.length > 0 && state.index >= state.clips.length) {
    return { kind: "ended" };
  }

  const clip = state.clips[state.index];
  if (!clip) {
    return { kind: "waiting", message: state.gone ? GONE_MESSAGE : "Preparo il percorso…" };
  }

  if (clip.status === "error") {
    return {
      kind: "waiting",
      message: `Generazione interrotta: ${clip.error ?? "errore sconosciuto"}`,
    };
  }

  if (clip.status !== "ready" || !clip.url) {
    // se il tour è sparito, l'attesa non finirà mai: dirlo è più utile che filare
    if (state.gone) return { kind: "waiting", message: GONE_MESSAGE };
    return {
      kind: "waiting",
      message: `Genero la clip ${state.index + 1} di ${state.clips.length}…`,
    };
  }

  const next = state.clips[state.index + 1];
  return { kind: "playing", clip, next: next?.status === "ready" ? next : null };
}
