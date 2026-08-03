import { useEffect, useRef } from "react";
import { playbackView, type TourState } from "../state/tourReducer";
import { CloseIcon } from "./icons";
import styles from "./TourOverlay.module.css";

interface Props {
  state: TourState;
  onClose: () => void;
  onClipEnded: () => void;
  onClipBroken: () => void;
  onSpeedChange: (value: number) => void;
}

export function TourOverlay({ state, onClose, onClipEnded, onClipBroken, onSpeedChange }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const preloadRef = useRef<HTMLVideoElement>(null);
  const view = playbackView(state);
  const src = view.kind === "playing" ? view.clip.url ?? null : null;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // la velocità va riapplicata a ogni sorgente: il load del media element
  // azzera playbackRate a defaultPlaybackRate, quindi fissiamo anche quello
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.defaultPlaybackRate = state.speed;
    el.playbackRate = state.speed;
  }, [state.speed, src]);

  const ready = view.kind === "playing";
  const pronte = state.clips.filter((clip) => clip.status === "ready").length;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Video del percorso">
      <div className={styles.stage}>
        <video
          ref={videoRef}
          className={styles.video}
          hidden={!ready}
          src={ready ? view.clip.url ?? undefined : undefined}
          muted
          playsInline
          autoPlay
          onEnded={onClipEnded}
          // una clip "pronta" secondo il server ma il cui buffer è uscito dallo
          // store fallisce il caricamento in silenzio: onEnded non scatta mai,
          // quindi la segniamo in errore così playbackView lo racconta
          onError={onClipBroken}
        />
        {/* la clip successiva si scalda in un secondo elemento: lo stacco è immediato */}
        <video
          ref={preloadRef}
          className={styles.preload}
          src={ready && view.next?.url ? view.next.url : undefined}
          muted
          preload="auto"
        />
        {view.kind !== "playing" ? (
          <p className={styles.status} role="status">
            {view.kind === "ended" ? "Fine del percorso." : view.message}
          </p>
        ) : null}
      </div>

      <div className={styles.bar}>
        {state.clips.length > 0 ? (
          <span className={styles.progress}>
            clip {Math.min(state.index + 1, state.clips.length)} di {state.clips.length} · {pronte} pronte
          </span>
        ) : null}

        <label className={styles.speed}>
          velocità <span className={styles.speedValue}>{state.speed}×</span>
          <input
            type="range"
            min={1}
            max={4}
            step={0.5}
            value={state.speed}
            onChange={(event) => onSpeedChange(Number(event.target.value))}
          />
        </label>

        <button type="button" className={styles.close} onClick={onClose}>
          <CloseIcon /> Chiudi
        </button>
      </div>
    </div>
  );
}
