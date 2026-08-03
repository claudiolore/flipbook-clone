import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ApiError, fetchTour, startTour } from "../api/client";
import { initialTourState, tourReducer, type TourState } from "./tourReducer";

const POLL_MS = 3000;

export interface UseTour {
  state: TourState;
  open: boolean;
  start: (pageIds: string[]) => Promise<void>;
  close: () => void;
  clipEnded: () => void;
  clipBroken: () => void;
  setSpeed: (value: number) => void;
}

export function useTour(): UseTour {
  const [state, dispatch] = useReducer(tourReducer, initialTourState);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  // the tour in progress: a response arriving for a tour already closed or
  // replaced has to be dropped, not applied on top of the new one
  const activeId = useRef<string | null>(null);
  // sequence number of the last start: a more recent start, or a close, drops
  // the response of an earlier start still in flight
  const startSeq = useRef(0);

  const stopPolling = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const poll = useCallback(
    async (tourId: string) => {
      try {
        const job = await fetchTour(tourId);
        if (activeId.current !== tourId) return;
        dispatch({ type: "polled", job });
        if (job.status === "pending" || job.status === "running") {
          timer.current = window.setTimeout(() => void poll(tourId), POLL_MS);
        }
      } catch (error) {
        if (activeId.current !== tourId) return;
        // status 0 = request lost in the network: not serious, we retry.
        // Any other code comes from the server and means the job is gone:
        // keeping on asking would be an infinite loop.
        if (error instanceof ApiError && error.status === 0) {
          timer.current = window.setTimeout(() => void poll(tourId), POLL_MS);
          return;
        }
        dispatch({ type: "gone" });
      }
    },
    [],
  );

  const start = useCallback(
    async (pageIds: string[]) => {
      const seq = ++startSeq.current;
      const job = await startTour(pageIds);
      // a more recent start, or a close, has won: drop this response
      if (startSeq.current !== seq) return;
      stopPolling();
      activeId.current = job.tourId;
      dispatch({ type: "started", job });
      setOpen(true);
      if (job.status === "pending" || job.status === "running") {
        timer.current = window.setTimeout(() => void poll(job.tourId), POLL_MS);
      }
    },
    [poll, stopPolling],
  );

  const close = useCallback(() => {
    startSeq.current += 1; // invalidates a start still in flight
    stopPolling();
    activeId.current = null;
    setOpen(false);
    dispatch({ type: "closed" });
  }, [stopPolling]);

  useEffect(() => stopPolling, [stopPolling]);

  return {
    state,
    open,
    start,
    close,
    clipEnded: useCallback(() => dispatch({ type: "clip-ended" }), []),
    clipBroken: useCallback(() => dispatch({ type: "clip-broken" }), []),
    setSpeed: useCallback((value: number) => dispatch({ type: "speed", value }), []),
  };
}
