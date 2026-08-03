import { useRef, useState, type ReactNode } from "react";
import type { Page } from "../types";
import styles from "./Canvas.module.css";

interface Props {
  page: Page | undefined;
  loading: string | null;
  empty: ReactNode;
  onDig: (point: { x: number; y: number }) => void;
  onPhotoDropped: (file: File) => void;
}

interface Ripple {
  key: number;
  left: number;
  top: number;
}

export function Canvas({ page, loading, empty, onDig, onPhotoDropped }: Props) {
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const rippleKey = useRef(0);

  function handleClick(event: React.MouseEvent<HTMLImageElement>) {
    if (loading) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const left = event.clientX - rect.left;
    const top = event.clientY - rect.top;

    const key = (rippleKey.current += 1);
    setRipples((current) => [...current, { key, left, top }]);
    window.setTimeout(() => setRipples((current) => current.filter((r) => r.key !== key)), 650);

    onDig({ x: left / rect.width, y: top / rect.height });
  }

  return (
    <div
      className={styles.area}
      data-drop={dropActive ? "on" : "off"}
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) onPhotoDropped(file);
      }}
    >
      {page ? (
        <figure
          className={styles.frame}
          style={{ aspectRatio: `${page.width} / ${page.height}` }}
        >
          <img
            key={page.id}
            className={styles.page}
            src={page.imageUrl}
            alt="Pagina generata. Clicca un punto per scavarci dentro."
            onClick={handleClick}
          />
          {ripples.map((ripple) => (
            <span
              key={ripple.key}
              className={styles.ripple}
              style={{ left: ripple.left, top: ripple.top }}
              aria-hidden="true"
            />
          ))}
        </figure>
      ) : (
        empty
      )}

      {loading ? (
        <div className={styles.developing} role="status">
          <span className={styles.developingText}>{loading}</span>
          <span className={styles.developingRule} aria-hidden="true" />
        </div>
      ) : null}
    </div>
  );
}
