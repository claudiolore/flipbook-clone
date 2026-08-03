import type { Clip, TourJob, TourStatus } from "../types";

export interface TourState {
  tourId: string | null;
  clips: Clip[];
  /** clip currently playing */
  index: number;
  status: TourStatus | "idle";
  /** the job no longer exists server-side: no clip will ever arrive again */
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
      // the server says the clip is ready but its buffer left the memory: the
      // <video> does not load and onEnded will never fire, so we say it out loud
      const clips = state.clips.map((clip, i) =>
        i === state.index
          ? { ...clip, status: "error" as const, error: "the clip is no longer in the server's memory" }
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
  "The video is no longer available: the server may have restarted. " +
  "Close and press Video again: the clips still in memory will be reused.";

export function playbackView(state: TourState): PlaybackView {
  if (state.clips.length > 0 && state.index >= state.clips.length) {
    return { kind: "ended" };
  }

  const clip = state.clips[state.index];
  if (!clip) {
    return { kind: "waiting", message: state.gone ? GONE_MESSAGE : "Preparing the chain…" };
  }

  if (clip.status === "error") {
    return {
      kind: "waiting",
      message: `Generation stopped: ${clip.error ?? "unknown error"}`,
    };
  }

  if (clip.status !== "ready" || !clip.url) {
    // if the tour is gone, the wait will never end: saying so beats spinning
    if (state.gone) return { kind: "waiting", message: GONE_MESSAGE };
    return {
      kind: "waiting",
      message: `Generating clip ${state.index + 1} of ${state.clips.length}…`,
    };
  }

  const next = state.clips[state.index + 1];
  return { kind: "playing", clip, next: next?.status === "ready" ? next : null };
}
