import type { PhotoDraft } from "../types";
import { CloseIcon } from "./icons";
import styles from "./PhotoChip.module.css";

interface Props {
  photo: PhotoDraft | null;
  asIs: boolean;
  onRemove: () => void;
  onAsIsChange: (value: boolean) => void;
}

export function PhotoChip({ photo, asIs, onRemove, onAsIsChange }: Props) {
  if (!photo) return null;
  return (
    <div className={styles.chip}>
      <img className={styles.thumb} src={photo.previewUrl} alt="" />
      <span className={styles.name}>{photo.name}</span>

      <label className={styles.switch}>
        <input
          type="checkbox"
          className={styles.input}
          checked={asIs}
          onChange={(event) => onAsIsChange(event.target.checked)}
        />
        <span className={styles.track} aria-hidden="true">
          <span className={styles.knob} />
        </span>
        <span className={styles.switchLabel}>usa la foto così com'è</span>
      </label>

      <button type="button" className={styles.remove} onClick={onRemove} aria-label="Rimuovi la foto">
        <CloseIcon />
      </button>
    </div>
  );
}
