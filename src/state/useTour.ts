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
  // il tour in corso: una risposta che arriva per un tour già chiuso o
  // sostituito va scartata, non applicata sopra quello nuovo
  const activeId = useRef<string | null>(null);
  // numero di sequenza dell'ultimo start: uno start più recente, o un close,
  // scarta la risposta di uno start precedente ancora in volo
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
        // status 0 = richiesta persa in rete: non è grave, si riprova.
        // Qualsiasi altro codice viene dal server e significa che il job non
        // c'è più: continuare a interrogarlo sarebbe un loop infinito.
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
      // uno start più recente, o un close, ha vinto: scarta questa risposta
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
    startSeq.current += 1; // invalida uno start ancora in volo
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
