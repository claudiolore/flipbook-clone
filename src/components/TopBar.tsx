import { PlayIcon } from "./icons";
import styles from "./TopBar.module.css";

interface Props {
  current: number;
  total: number;
  tourEnabled: boolean;
  resetEnabled: boolean;
  onTour: () => void;
  onReset: () => void;
}

const pad = (n: number) => String(Math.max(n, 0)).padStart(2, "0");

export function TopBar({ current, total, tourEnabled, resetEnabled, onTour, onReset }: Props) {
  return (
    <div className={styles.bar}>
      <span className={styles.wordmark}>Infinite Book</span>
      <span className={styles.counter} aria-live="polite">
        {pad(current)} <span className={styles.slash}>/</span> {pad(total)}
      </span>
      <div className={styles.actions}>
        <button type="button" className={styles.action} onClick={onTour} disabled={!tourEnabled}>
          <PlayIcon /> Video
        </button>
        <button type="button" className={styles.action} onClick={onReset} disabled={!resetEnabled}>
          Start over
        </button>
      </div>
    </div>
  );
}
