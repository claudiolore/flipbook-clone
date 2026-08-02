import { CloseIcon } from "./icons";
import styles from "./ErrorBanner.module.css";

interface Props {
  message: string | null;
  onDismiss: () => void;
}

export function ErrorBanner({ message, onDismiss }: Props) {
  if (!message) return null;
  return (
    <p className={styles.banner} role="alert">
      <span className={styles.text}>{message}</span>
      <button type="button" className={styles.close} onClick={onDismiss} aria-label="Chiudi">
        <CloseIcon />
      </button>
    </p>
  );
}
